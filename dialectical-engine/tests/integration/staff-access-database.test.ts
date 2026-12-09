import { withMailLocale } from '../../packages/db/src/mail-locale.js';
import { initializeOwnerRecoveryFixture, prepareOwnerRecoveryFixture } from '../support/staffOwnerRecoveryFixture.js';
import { authorizeStaffAlertFixture } from '../support/staffAlertReadiness.js';
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { applyRecordedMigrations, authBranchCohort, authBranchMigrationsBefore } from "../support/authBranchLineage.js";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FileUserDekStore, generateDek, loadKek, destroyKek, encrypt, decrypt, type AeadAad, type AuditContextHasher } from "@debateai/crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, PostgresStaffRepository, PostgresSessionRepository, type Pool } from "@debateai/db";
import { createSystemTwin } from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let runtime: Pool;
/** 0171: the API's system login, the runtime role and the cross-account marker, which since 0171 alone may grant, accept and check a capability. */
let system: Pool;
/** The authorization runtime's login, which keeps 0085's hold question since 0171 took it from debateai_runtime. */
let authorization: Pool;
const hash = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const envelope = { v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" };
const alertFor = async(operationId:string,event:string) => {await authorizeStaffAlertFixture(database.pool,operationId);return {schema:"staff-alert-v1",event,operationId,envelope};};
async function account() {
  const userId=randomUUID(), sessionId=randomUUID(), factorId=randomUUID();
  await database.pool.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at) VALUES ($1,$2,'{}','{}','fixture-password',$3,'active',now())`,[userId,createHash("sha256").update(userId).digest(),userId]);
  await database.pool.query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at,last_accepted_step) VALUES ($1,$2,'totp','{}','active',now(),now(),1)`,[factorId,userId]);
  await database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,idle_expires_at,absolute_expires_at,last_mfa_at) VALUES ($1,$2,$3,$4,'{}',now()+interval '1 hour',now()+interval '2 hours',now())`,[sessionId,userId,hash(sessionId),hash('csrf'+sessionId)]);
  await database.pool.query(`INSERT INTO identity.channel_binding(user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,'email','{}','verified',now(),now())`,[userId]);
  const ownerRef=(await database.pool.query('SELECT owner_ref FROM identity."user" WHERE user_id=$1',[userId])).rows[0].owner_ref as string;
  return { userId,sessionId,factorId,ownerRef };
}
async function staff(owner=false) {
  const a=await account(), staffId=randomUUID(), privilegeSessionId=randomUUID(), tokenHash=hash(privilegeSessionId);
  const capabilities=owner ? ['TEAM_READ','TEAM_INVITE','TEAM_GRANT','TEAM_DISABLE','AUDIT_READ','EMERGENCY_DISABLE'] : ['TEAM_READ'];
  await database.pool.query(`INSERT INTO staff.subject(staff_id,user_id,state,capabilities) VALUES ($1,$2,'ACTIVE',$3)`,[staffId,a.userId,capabilities]);
  if(owner) await database.pool.query('UPDATE staff.owner_designation SET active=false WHERE active');
  if(owner) await database.pool.query(`INSERT INTO staff.owner_designation(staff_id) VALUES ($1)`,[staffId]);
  await database.pool.query(`INSERT INTO staff.privilege_session(privilege_session_id,staff_id,user_id,ordinary_session_id,token_hash,security_epoch,account_security_epoch,grant_revision,idle_expires_at,absolute_expires_at) VALUES($1,$2,$3,$4,$5,0,0,0,now()+interval '15 minutes',now()+interval '8 hours')`,[privilegeSessionId,staffId,a.userId,a.sessionId,tokenHash]);
  const context={staffId,userId:a.userId,ordinarySessionId:a.sessionId,privilegeSessionId,designation:owner?'OWNER':'DELEGATED',securityEpoch:0,accountSecurityEpoch:0,grantRevision:0,capabilities};
  return {...a,staffId,tokenHash,context};
}
async function proof(actor:Awaited<ReturnType<typeof staff>>, action:string,targetId:string, expectedRevision=0) {
  const operationId=randomUUID(), proofId=randomUUID(), binding={action,targetId,expectedRevision,operationId,bodySha256:hash(operationId).slice(7)};
  await database.pool.query(`INSERT INTO staff.action_proof(proof_id,staff_id,user_id,ordinary_session_id,privilege_session_id,security_epoch,account_security_epoch,grant_revision,binding,credential_id,expires_at) VALUES($1,$2,$3,$4,$5,0,0,0,$6,'fixture-verified-key',now()+interval '5 minutes')`,[proofId,actor.staffId,actor.userId,actor.sessionId,actor.context.privilegeSessionId,binding]);
  await authorizeStaffAlertFixture(database.pool,operationId);return {proofId,operationId,binding};
}
async function invite(actor:Awaited<ReturnType<typeof staff>>,target:Awaited<ReturnType<typeof account>>) {
  const p=await proof(actor,'TEAM_INVITE',target.userId), tokenHash=hash(p.operationId);
  const result=await runtime.query(`SELECT staff.invite($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8,$9::jsonb,$10::jsonb) AS receipt`,[actor.context,p.proofId,p.binding,target.userId,['TEAM_READ'],p.operationId,{code:'TEAM_ONBOARDING'},tokenHash,await alertFor(p.operationId,'INVITE'),{schema:'staff-invitation-delivery-v1',operationId:p.operationId,envelope}]);
  const invitationId=(await database.pool.query(`SELECT invitation_id FROM staff.invitation WHERE operation_id=$1`,[p.operationId])).rows[0].invitation_id;
  return {invitationId,tokenHash,receipt:result.rows[0].receipt};
}
async function invitationProof(invitationId:string,target:Awaited<ReturnType<typeof account>>) {
  const proofId=randomUUID();
  await database.pool.query(`INSERT INTO staff.invitation_proof(proof_id,invitation_id,user_id,ordinary_session_id,issuer_security_epoch,target_account_security_epoch,invitation_revision,credential_id,expires_at) SELECT $1,invitation_id,$2,$3,issuer_security_epoch,target_account_security_epoch,revision,'fixture-verified-key',now()+interval '5 minutes' FROM staff.invitation WHERE invitation_id=$4`,[proofId,target.userId,target.sessionId,invitationId]);
  return proofId;
}
async function passkey(a:Awaited<ReturnType<typeof account>>,credentialId:string) {
  const factorId=randomUUID();
  await withMailLocale(database.pool, 'en', (c) => c.query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,credential_id,public_key,state,created_at,verified_at,relying_party_id,credential_origin,user_verification_required,backup_eligible,backup_state,device_label_ciphertext,signature_counter) VALUES($4,$1,'passkey',$2,'{"format":"COSE_KEY_BASE64URL_V1","value":"YQ"}','active',now(),now(),'localhost','https://localhost',true,false,false,$3,0)`,[a.userId,credentialId,{...envelope,keyId:`passkey-label:${factorId}:v1`},factorId]));
}
async function prerequisite(a:Awaited<ReturnType<typeof account>>,purpose='KEY_PREREGISTRATION',commandId:string|null=null,nonce:string|null=null,step=2) {
  const handle=hash(randomUUID()),replacement=hash(randomUUID());
  const value=(await runtime.query('SELECT staff.step_up_prerequisite($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13,$14,$15) AS value',[a.userId,a.ownerRef,'fixture-password',a.factorId,step,a.sessionId,hash(a.sessionId),replacement,hash('new-csrf'+replacement),{}, {ipArgon2id:'argon2id-audit:v1:'+'0'.repeat(64),userAgentArgon2id:'argon2id-audit:v1:'+'1'.repeat(64)},handle,purpose,commandId,nonce])).rows[0].value;
  return {handle,replacement,value};
}
async function pending(operation:Promise<unknown>) {
  expect(await Promise.race([operation.then(()=>false,()=>false),new Promise<boolean>(resolve=>setTimeout(()=>resolve(true),50))])).toBe(true);
}
beforeAll(async()=>{
  database=await startTestDatabase();
  // Apply the historical chain once on this private fixture and retain exact owner/ACL witnesses.
  // The auth branch's own chain (tests/support/authBranchLineage.ts): dev's same-numbered files are not part of it.
  const historical=await authBranchMigrationsBefore('0085_staff_access_foundation.sql');expect(historical).toHaveLength(92);
  const client=await database.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('CREATE TABLE public.debateai_schema_migration(name text PRIMARY KEY CHECK(length(btrim(name))>0),applied_at timestamptz NOT NULL)');
    for(const name of historical){const sql=await readFile('migrations/'+name,'utf8');try{await client.query(sql);}catch(error){console.error('[STAFF_MIGRATION_ORIGINAL_FAILURE]',{name,sql,error});throw error;}await client.query('INSERT INTO public.debateai_schema_migration VALUES($1,statement_timestamp())',[name]);}
    await client.query('COMMIT');
  } catch(error){await client.query('ROLLBACK');throw error;} finally {client.release();}
  const guardedFunctions=["identity.lock_account_t9_internal", "identity.lock_mfa_enrollment_bearer_internal", "identity.record_verification_delivery_with_audit", "identity.prepare_account_erasure", "identity.finalize_account_erasure", "core.append_run_ownership_event", "identity.audit_publication_preflight_denial", "core.transition_run_publication", "core.prepare_run_key_provision", "core.lock_run_key_provision_for_commit", "serve.prepare_publication_key_provision", "serve.abandon_publication_key_provision", "identity.create_pending_account_with_audit", "identity.consume_verification_with_audit", "identity.prepare_verification_resend_with_audit", "identity.reserve_publication_event_refs", "core.prepare_private_run_erasure", "core.resume_private_run_erasure", "core.finalize_private_run_erasure", "identity.schedule_account_erasure", "identity.cancel_current_account_erasure", "core.claim_legacy_runs"];
  const identityWitness=async()=>(await database.pool.query(`SELECT p.oid::regprocedure::text AS signature,pg_get_userbyid(p.proowner) AS owner,p.proacl::text AS acl,encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') AS definition_sha256 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname||'.'||p.proname=ANY($1::text[]) ORDER BY signature`,[guardedFunctions])).rows;
  const before=await identityWitness();expect(before).toHaveLength(22);
  // Finish the auth branch's cohort as it shipped, so migrate() upgrades a recognised lineage (auth94).
  await applyRecordedMigrations(database.pool,(await authBranchCohort()).filter(name=>!historical.includes(name)));await migrate(database.pool);await initializeOwnerRecoveryFixture(database.pool,database.connectionString);const after=await identityWitness();
  const phoneSignature='identity.create_pending_account_with_audit(uuid,bytea,jsonb,jsonb,text,text,timestamp with time zone,timestamp with time zone,text,timestamp with time zone,jsonb,jsonb,text,text,timestamp with time zone)';
  // 0110 (delete-public-debates, applied once by migration-forward110.ts) adds a second overload of a guarded name: the
  // account-erasure schedule that also records the owner's choice for published debates. The 4-argument original stays.
  const choiceScheduleSignature='identity.schedule_account_erasure(uuid,uuid,uuid,text,boolean)';
  const originalScheduleSignature='identity.schedule_account_erasure(uuid,uuid,uuid,text)';
  // 0171 (the security review) adds a third: the verification delivery that names the token its mail carried. The original, which named any
  // account's user id, is no role's from then on, its owner's alone.
  const tokenDeliverySignature='identity.record_verification_delivery_with_audit(uuid,text,timestamp with time zone,boolean,text,jsonb)';
  const originalDeliverySignature='identity.record_verification_delivery_with_audit(uuid,timestamp with time zone,boolean,text,jsonb)';
  const historicalAfter=after.filter(row=>row.signature!==phoneSignature&&row.signature!==choiceScheduleSignature&&row.signature!==tokenDeliverySignature);
  const reservedSignature='identity.create_pending_account_reserved_with_audit(uuid,bytea,jsonb,jsonb,text,text,timestamptz,timestamptz,text,bigint,jsonb,jsonb,text,text,timestamptz)';
  const retiredResendSignature='identity.prepare_verification_resend_with_audit(bytea,text,timestamp with time zone,timestamp with time zone,bigint,jsonb)';
  const can=async(role:string,signature:string)=>(await database.pool.query("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[role,signature])).rows[0].allowed as boolean;

  expect(after).toHaveLength(25);
  expect(historicalAfter.map(({signature,owner})=>({signature,owner}))).toEqual(before.map(({signature,owner})=>({signature,owner})));
  const oldConstructor=before.find(row=>row.signature.startsWith('identity.create_pending_account_with_audit('))!;
  expect(after.find(row=>row.signature===phoneSignature)!.owner).toBe(oldConstructor.owner);
  for(const original of before) {
    const migrated=historicalAfter.find(row=>row.signature===original.signature)!;
    if(original.signature.startsWith('identity.lock_account_t9_internal('))continue;
    if(original.signature===oldConstructor.signature || original.signature===retiredResendSignature || original.signature===originalDeliverySignature) {
      for(const role of ['debateai_runtime','debateai_authorization_runtime','debateai_replay','public'])expect(await can(role,original.signature),`${role}:${original.signature}`).toBe(false);
      expect(await can(original.owner,original.signature)).toBe(true);
    } else expect(migrated.acl).toBe(original.acl);
  }
  for(const role of ['debateai_runtime','debateai_authorization_runtime','debateai_replay','public'])expect(await can(role,phoneSignature),`${role}:${phoneSignature}`).toBe(false);
  expect(await can(oldConstructor.owner,phoneSignature)).toBe(true);
  // The choice overload has the original's definer owner and exactly its ACL: EXECUTE for the erasure runtime only.
  const originalSchedule=before.find(row=>row.signature===originalScheduleSignature)!,choiceSchedule=after.find(row=>row.signature===choiceScheduleSignature)!;
  expect(choiceSchedule.owner).toBe(originalSchedule.owner);
  expect(choiceSchedule.acl).toBe(originalSchedule.acl);
  expect((await database.pool.query("SELECT coalesce(r.rolname,'PUBLIC') AS grantee,a.privilege_type,a.is_grantable FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner",[choiceScheduleSignature])).rows).toEqual([{grantee:'debateai_erasure_runtime',privilege_type:'EXECUTE',is_grantable:false}]);
  expect(await can('debateai_erasure_runtime',choiceScheduleSignature)).toBe(true);
  for(const role of ['debateai_runtime','debateai_authorization_runtime','debateai_replay','public'])expect(await can(role,choiceScheduleSignature),`${role}:${choiceScheduleSignature}`).toBe(false);
  expect(await can(choiceSchedule.owner,choiceScheduleSignature)).toBe(true);
  // The token-bound delivery has the original's definer owner and EXECUTE for the runtime role alone, as the original had.
  const originalDelivery=before.find(row=>row.signature===originalDeliverySignature)!,tokenDelivery=after.find(row=>row.signature===tokenDeliverySignature)!;
  expect(tokenDelivery.owner).toBe(originalDelivery.owner);
  expect((await database.pool.query("SELECT coalesce(r.rolname,'PUBLIC') AS grantee,a.privilege_type,a.is_grantable FROM pg_proc p CROSS JOIN LATERAL aclexplode(p.proacl) a LEFT JOIN pg_roles r ON r.oid=a.grantee WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner",[tokenDeliverySignature])).rows).toEqual([{grantee:'debateai_runtime',privilege_type:'EXECUTE',is_grantable:false}]);
  const reserved=(await database.pool.query("SELECT pg_get_userbyid(proowner) AS owner,proconfig FROM pg_proc WHERE oid=$1::regprocedure",[reservedSignature])).rows[0];
  expect(reserved).toEqual({owner:oldConstructor.owner,proconfig:['search_path=pg_catalog']});
  expect(await can('debateai_runtime',reservedSignature)).toBe(true);
  expect(await can('public',reservedSignature)).toBe(false);expect(await can('debateai_replay',reservedSignature)).toBe(false);
  console.info('[STAFF_IDENTITY_OWNER_ACL]',JSON.stringify({before,after}));
  await database.pool.query(`CREATE ROLE staff_test_runtime LOGIN PASSWORD 'staff-test-only-password' IN ROLE debateai_runtime`);
  const url=new URL(database.connectionString);url.username='staff_test_runtime';url.password='staff-test-only-password';runtime=createPool(url.toString());
  system=createPool(await createSystemTwin(database,'staff_test_system',['debateai_runtime']));
  await database.pool.query(`CREATE ROLE staff_test_authorization LOGIN PASSWORD 'staff-test-authorization-only' IN ROLE debateai_authorization_runtime`);
  const authorizationUrl=new URL(database.connectionString);authorizationUrl.username='staff_test_authorization';authorizationUrl.password='staff-test-authorization-only';
  authorization=createPool(authorizationUrl.toString());
},120000);
afterAll(async()=>{await runtime?.end();await system?.end();await authorization?.end();await database?.stop();});
describe('persistent staff authority on disposable PostgreSQL',()=>{
  it('denies direct staff tables and receipt forgery under the actual runtime principal',async()=>{
    for(const sql of ['SELECT * FROM staff.subject',`UPDATE staff.subject SET state='DISABLED'`,'DELETE FROM staff.audit_event','TRUNCATE staff.alert_outbox',`SELECT staff.prepare_owner_command('BOOTSTRAP',gen_random_uuid(),NULL,ARRAY['a','b'],gen_random_uuid(),'${hash('nonce')}')`]) await expect(runtime.query(sql)).rejects.toMatchObject({code:'42501'});
  });
  it('reads only live persisted authority and never invitation authority',async()=>{
    const actor=await staff();
    expect((await runtime.query('SELECT staff.read_context($1,$2,$3) AS context',[actor.userId,actor.sessionId,actor.tokenHash])).rows[0].context.staffId).toBe(actor.staffId);
    await database.pool.query('UPDATE identity.session SET revoked_at=now() WHERE session_id=$1',[actor.sessionId]);
    expect((await runtime.query('SELECT staff.read_context($1,$2,$3) AS context',[actor.userId,actor.sessionId,actor.tokenHash])).rows[0].context).toBeNull();
  });
  it('binds invitation target, issuer epoch, TTL and one-use proof; acceptance issues no staff session',async()=>{
    const owner=await staff(true), target=await account(), other=await account(), inv=await invite(owner,target);
    expect((await runtime.query('SELECT staff.read_invitation_context($1,$2,$3) AS context',[other.userId,other.sessionId,inv.tokenHash])).rows[0].context).toBeNull();
    const p=await invitationProof(inv.invitationId,target), op=randomUUID();
    await expect(system.query('SELECT staff.accept($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[inv.invitationId,target.userId,target.sessionId,p, {operationId:op,reason:{code:'TEAM_ONBOARDING'}},await alertFor(op,'ACCEPT')])).resolves.toBeDefined();
    expect((await database.pool.query('SELECT count(*)::int AS count FROM staff.privilege_session WHERE user_id=$1',[target.userId])).rows[0].count).toBe(0);
    await expect(system.query('SELECT staff.accept($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[inv.invitationId,target.userId,target.sessionId,p,{operationId:randomUUID(),reason:{code:'TEAM_ONBOARDING'}},{}])).rejects.toThrow('STAFF_INVITATION_INVALID');
    await database.pool.query('UPDATE staff.owner_designation SET active=false WHERE staff_id=$1',[owner.staffId]);
  });
  it('rejects stale invitation acceptance after issuer disable or target hold',async()=>{
    const owner=await staff(true),target=await account(),inv=await invite(owner,target),p=await invitationProof(inv.invitationId,target);
    await database.pool.query('UPDATE staff.subject SET security_epoch=1 WHERE staff_id=$1',[owner.staffId]);
    await expect(system.query('SELECT staff.accept($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[inv.invitationId,target.userId,target.sessionId,p,{operationId:randomUUID(),reason:{code:'TEAM_ONBOARDING'}},{}])).rejects.toThrow('STAFF_INVITATION_INVALID');
    await database.pool.query('UPDATE staff.owner_designation SET active=false WHERE staff_id=$1',[owner.staffId]);
  });
  it('refuses reserved capabilities, stale revisions and forged binding bodies',async()=>{
    const owner=await staff(true),target=await staff(),p=await proof(owner,'TEAM_GRANT',target.staffId);
    await expect(system.query('SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,p.binding,target.staffId,['ALLOWANCE_WRITE'],p.operationId,{code:'GRANT_CHANGE'},await alertFor(p.operationId,'GRANT')])).rejects.toThrow('STAFF_CAPABILITIES_INVALID');
    await expect(system.query('SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,{...p.binding,bodySha256:'0'.repeat(64)},target.staffId,['TEAM_READ'],p.operationId,{code:'GRANT_CHANGE'},await alertFor(p.operationId,'GRANT')])).rejects.toThrow('STAFF_PROOF_INVALID');
    await database.pool.query('UPDATE staff.owner_designation SET active=false WHERE staff_id=$1',[owner.staffId]);
  });
  it('rolls back grant, consumed proof and audit when encrypted outbox persistence fails',async()=>{
    const owner=await staff(true),target=await staff(),p=await proof(owner,'TEAM_GRANT',target.staffId);
    await expect(system.query('SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,p.binding,target.staffId,['AUDIT_READ'],p.operationId,{code:'GRANT_CHANGE'},{plaintext:'forbidden'}])).rejects.toThrow('STAFF_ALERT_INVALID');
    expect((await database.pool.query('SELECT grant_revision FROM staff.subject WHERE staff_id=$1',[target.staffId])).rows[0].grant_revision).toBe('0');
    expect((await database.pool.query('SELECT consumed_at FROM staff.action_proof WHERE proof_id=$1',[p.proofId])).rows[0].consumed_at).toBeNull();
    expect((await database.pool.query('SELECT count(*)::int AS count FROM staff.audit_event WHERE operation_id=$1',[p.operationId])).rows[0].count).toBe(0);
    await database.pool.query('UPDATE staff.owner_designation SET active=false WHERE staff_id=$1',[owner.staffId]);
  });
  it('linearizes grant after committed disable using a two-connection subject barrier',async()=>{
    const owner=await staff(true),target=await staff(),p=await proof(owner,'TEAM_GRANT',target.staffId),barrier=await database.pool.connect();
    await barrier.query('BEGIN');await barrier.query('SELECT identity.lock_security_subjects($1::uuid[])',[[owner.userId,target.userId]]);
    const operation=system.query('SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,p.binding,target.staffId,['TEAM_READ'],p.operationId,{code:'GRANT_CHANGE'},await alertFor(p.operationId,'GRANT')]);
    const rejected=expect(operation).rejects.toThrow('STAFF_TARGET_INVALID');await pending(operation);
    const disabled=await proof(owner,'TEAM_DISABLE',target.staffId);
    await barrier.query('SELECT staff.disable($1::jsonb,$2,$3::jsonb,$4,$5,$6,$7::jsonb,$8::jsonb)',[owner.context,disabled.proofId,disabled.binding,target.staffId,'OFFBOARD',disabled.operationId,{code:'OFFBOARDING'},await alertFor(disabled.operationId,'DISABLE')]);await barrier.query('COMMIT');barrier.release();await rejected;
    await database.pool.query('UPDATE staff.owner_designation SET active=false WHERE staff_id=$1',[owner.staffId]);
  });
  it('singleton Owner marker serializes competing first inserts on two connections',async()=>{
    const a=await database.pool.connect(),b=await database.pool.connect(),op=randomUUID();
    try {
      await a.query('BEGIN');await a.query('INSERT INTO staff.bootstrap_marker(singleton,operation_id) VALUES(true,$1)',[op]);
      const operation=b.query('INSERT INTO staff.bootstrap_marker(singleton,operation_id) VALUES(true,$1)',[randomUUID()]);const rejected=expect(operation).rejects.toMatchObject({code:'23505'});
      await pending(operation);await a.query('COMMIT');await rejected;
      expect((await database.pool.query('SELECT count(*)::int AS count FROM staff.bootstrap_marker')).rows[0].count).toBe(1);
    } finally {await a.query('ROLLBACK');a.release();b.release();}
  });
  it('severs staff mapping on account erasure and retains the irreversible bootstrap marker',async()=>{
    const actor=await staff();const op=(await database.pool.query('SELECT operation_id FROM staff.bootstrap_marker')).rows[0].operation_id;
    await database.pool.query('DELETE FROM identity."user" WHERE user_id=$1',[actor.userId]);
    const row=(await database.pool.query('SELECT user_id,state FROM staff.subject WHERE staff_id=$1',[actor.staffId])).rows[0];expect(row.user_id).toBeNull();expect(row.state).toBe('ERASED');
    expect((await database.pool.query('SELECT operation_id FROM staff.bootstrap_marker')).rows[0].operation_id).toBe(op);
    await expect(database.pool.query('DELETE FROM staff.bootstrap_marker')).rejects.toMatchObject({code:'55000'});
  });
  it('holds prevent ordinary account lock, refresh and login challenge issuance',async()=>{
    const a=await account();await database.pool.query('INSERT INTO identity.account_security_hold(user_id,held,security_epoch) VALUES($1,true,1)',[a.userId]);
    expect((await authorization.query('SELECT identity.read_account_security_hold($1) AS held',[a.userId])).rows[0].held).toBe(true);
    expect((await database.pool.query('SELECT * FROM identity.lock_account_t9_internal($1,true)',[a.userId])).rowCount).toBe(0);
    expect((await database.pool.query(`SELECT * FROM identity.authenticate_session_t9($1,$2,now(),now()+interval '1 hour')`,[hash(a.sessionId),hash('binding')])).rowCount).toBe(0);
  });
  it('keeps audit and outbox immutable even under their definer owner',async()=>{
    const owner=await staff(true),target=await staff(),p=await proof(owner,'TEAM_GRANT',target.staffId);
    await system.query('SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,p.binding,target.staffId,['AUDIT_READ'],p.operationId,{code:'GRANT_CHANGE'},await alertFor(p.operationId,'GRANT')]);
    for(const sql of [`UPDATE staff.audit_event SET event_type='DISABLE'`,'DELETE FROM staff.alert_outbox','TRUNCATE staff.audit_event CASCADE'])await expect(database.pool.query(sql)).rejects.toMatchObject({code:'55000'});
    await database.pool.query('UPDATE staff.owner_designation SET active=false WHERE staff_id=$1',[owner.staffId]);
  });

  it('blocks accept after a target disable wins the subject barrier, issuing no new staff session',async()=>{
    const owner=await staff(true),target=await account(),inv=await invite(owner,target),p=await invitationProof(inv.invitationId,target),op=randomUUID(),barrier=await database.pool.connect();
    await barrier.query('BEGIN');await barrier.query('SELECT identity.lock_security_subjects($1::uuid[])',[[target.userId,owner.userId]]);
    const operation=system.query('SELECT staff.accept($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[inv.invitationId,target.userId,target.sessionId,p,{operationId:op,reason:{code:'TEAM_ONBOARDING'}},await alertFor(op,'ACCEPT')]);
    const rejected=expect(operation).rejects.toThrow('STAFF_INVITATION_INVALID');await pending(operation);
    const targetStaff=randomUUID();await barrier.query("INSERT INTO staff.subject(staff_id,user_id,capabilities) VALUES($1,$2,'{TEAM_READ}')",[targetStaff,target.userId]);
    const disabled=await proof(owner,'EMERGENCY_DISABLE',targetStaff);await barrier.query('SELECT staff.disable($1::jsonb,$2,$3::jsonb,$4,$5,$6,$7::jsonb,$8::jsonb)',[owner.context,disabled.proofId,disabled.binding,targetStaff,'COMPROMISE',disabled.operationId,{code:'SECURITY_RESPONSE'},await alertFor(disabled.operationId,'DISABLE')]);await barrier.query('COMMIT');barrier.release();await rejected;
    expect((await database.pool.query("SELECT count(*)::int AS count FROM staff.subject WHERE user_id=$1 AND state='ACTIVE'",[target.userId])).rows[0].count).toBe(0);
  });
  it('compromise disable durably revokes ordinary credentials and invalidates persistent staff authority',async()=>{
    const owner=await staff(true),target=await staff(),p=await proof(owner,'EMERGENCY_DISABLE',target.staffId);
    await runtime.query('SELECT staff.disable($1::jsonb,$2,$3::jsonb,$4,$5,$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,p.binding,target.staffId,'COMPROMISE',p.operationId,{code:'SECURITY_RESPONSE'},await alertFor(p.operationId,'DISABLE')]);
    expect((await authorization.query('SELECT identity.read_account_security_hold($1) AS held',[target.userId])).rows[0].held).toBe(true);
    expect((await runtime.query('SELECT staff.read_context($1,$2,$3) AS context',[target.userId,target.sessionId,target.tokenHash])).rows[0].context).toBeNull();
    expect((await database.pool.query('SELECT state FROM identity.mfa_factor WHERE mfa_factor_id=$1',[target.factorId])).rows[0].state).toBe('revoked');
    expect((await database.pool.query('SELECT count(*)::int AS count FROM staff.alert_outbox o JOIN staff.audit_event a USING(event_id) WHERE a.operation_id=$1',[p.operationId])).rows[0].count).toBe(1);
  });
  it('audit failure rolls back compromise hold and revocation as well as grant mutation',async()=>{
    const owner=await staff(true),target=await staff(),p=await proof(owner,'EMERGENCY_DISABLE',target.staffId);
    await database.pool.query(`CREATE FUNCTION public.staff_test_audit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture-audit-failure'; END $$; CREATE TRIGGER staff_test_audit_failure BEFORE INSERT ON staff.audit_event FOR EACH ROW EXECUTE FUNCTION public.staff_test_audit_failure()`);
    try {
      await expect(runtime.query('SELECT staff.disable($1::jsonb,$2,$3::jsonb,$4,$5,$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,p.binding,target.staffId,'COMPROMISE',p.operationId,{code:'SECURITY_RESPONSE'},await alertFor(p.operationId,'DISABLE')])).rejects.toThrow('fixture-audit-failure');
      expect((await database.pool.query('SELECT state FROM staff.subject WHERE staff_id=$1',[target.staffId])).rows[0].state).toBe('ACTIVE');
      expect((await authorization.query('SELECT identity.read_account_security_hold($1) AS held',[target.userId])).rows[0].held).toBe(false);
      expect((await database.pool.query('SELECT revoked_at FROM identity.session WHERE session_id=$1',[target.sessionId])).rows[0].revoked_at).toBeNull();
    } finally {await database.pool.query('DROP TRIGGER staff_test_audit_failure ON staff.audit_event;DROP FUNCTION public.staff_test_audit_failure()');}
  });
  it('does not authorize an invitation projection as a TEAM, AUDIT or elevation context',async()=>{
    const owner=await staff(true),target=await account(),inv=await invite(owner,target),context=(await runtime.query('SELECT staff.read_invitation_context($1,$2,$3) AS context',[target.userId,target.sessionId,inv.tokenHash])).rows[0].context;
    for(const cap of ['TEAM_READ','AUDIT_READ','TEAM_GRANT'])expect((await system.query('SELECT staff.authorize_action($1::jsonb,$2) AS valid',[context,cap])).rows[0].valid).toBe(false);
    const p=await invitationProof(inv.invitationId,target),different=await invite(owner,await account());
    await expect(system.query('SELECT staff.accept($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[different.invitationId,target.userId,target.sessionId,p,{operationId:randomUUID(),reason:{code:'TEAM_ONBOARDING'}},{}])).rejects.toThrow('STAFF_INVITATION_INVALID');
  });
});

// 0171 took 0085's first ceremonies (the registration, invitation and owner possession challenges, the invitation's proof and the possession
// receipt) back from every role: 0086's owned ceremony replaced them, and 0094's owned assertion completes the last two as their owner. They run
// here as the superuser, so their SQL stays proven for that one caller; the runtime login is refused each.
describe('scoped rotation, JIT and trusted ceremony persistence',()=>{
 it('persists a real factor/session rotation receipt and consumes KEY once',async()=>{
  const a=await account(),r=await prerequisite(a);
  for(const [sql,values] of [['SELECT staff.begin_registration_challenge($1,$2,$3,$4)',[a.userId,a.sessionId,r.handle,hash(randomUUID())]],
    ['SELECT staff.begin_invitation_challenge($1,$2,$3,$4,$5)',[a.userId,a.sessionId,hash(randomUUID()),hash(randomUUID()),'k']],
    ['SELECT staff.complete_invitation_proof($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),a.userId,a.sessionId,'k',1,'localhost','https://localhost']],
    ['SELECT staff.begin_owner_possession_challenge($1,$2,$3,$4,$5,$6,$7)',[a.userId,a.sessionId,randomUUID(),hash('n'),'k',r.handle,hash(randomUUID())]],
    ['SELECT staff.complete_owner_possession($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),a.userId,a.sessionId,'k',1,'localhost','https://localhost']]] as const)
   await expect(runtime.query(sql,[...values]),sql).rejects.toMatchObject({code:'42501'});
  const row=(await database.pool.query('SELECT r.*,p.factor_receipt_id FROM staff.password_totp_rotation_receipt r JOIN staff.prerequisite_receipt p ON p.factor_receipt_id=r.receipt_id WHERE p.receipt_id=$1',[r.value.receiptId])).rows[0];
  expect(row.factor_id).toBe(a.factorId);expect(row.accepted_step).toBe('2');expect(row.rotated_token_hash).toBe(r.replacement);
  await expect(database.pool.query('SELECT staff.begin_registration_challenge($1,$2,$3,$4)',[a.userId,a.sessionId,hash('unbacked'),hash(randomUUID())])).rejects.toThrow('STAFF_PREREQUISITE_INVALID');
  const challenge=(await database.pool.query('SELECT staff.begin_registration_challenge($1,$2,$3,$4) AS id',[a.userId,a.sessionId,r.handle,hash(randomUUID())])).rows[0].id;
  expect(challenge).toBeTypeOf('string');
  await expect(database.pool.query('SELECT staff.begin_registration_challenge($1,$2,$3,$4)',[a.userId,a.sessionId,r.handle,hash(randomUUID())])).rejects.toThrow('STAFF_PREREQUISITE_INVALID');
 });
 it('rejects normal login timestamps, stale factor steps and later session rotation',async()=>{
  const a=await account();await expect(prerequisite(a,'KEY_PREREGISTRATION',null,null,1)).rejects.toThrow('STAFF_PREREQUISITE_INVALID');
  expect((await database.pool.query('SELECT count(*)::int AS n FROM staff.password_totp_rotation_receipt WHERE user_id=$1',[a.userId])).rows[0].n).toBe(0);
  const r=await prerequisite(a);await database.pool.query('UPDATE identity.session SET token_hash=$1 WHERE session_id=$2',[hash('later-rotation'),a.sessionId]);
  await expect(database.pool.query('SELECT staff.begin_registration_challenge($1,$2,$3,$4)',[a.userId,a.sessionId,r.handle,hash(randomUUID())])).rejects.toThrow('STAFF_PREREQUISITE_INVALID');
 });
 it('keeps every new function PUBLIC closed and grants exact runtime/recovery overloads',async()=>{
  const rows=(await database.pool.query(`SELECT n.nspname,p.proname,p.oid::regprocedure::text AS signature,pg_get_userbyid(p.proowner) AS owner,
    EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public,
    has_function_privilege('debateai_runtime',p.oid,'EXECUTE') AS runtime,has_function_privilege('debateai_staff_recovery',p.oid,'EXECUTE') AS recovery,
    has_function_privilege('debateai_rls_all_accounts',p.oid,'EXECUTE') AS marker
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='staff' OR (n.nspname='identity' AND p.proname IN('lock_security_subjects','read_account_security_hold','staff_rotation_binding_current')) ORDER BY signature`)).rows;
  const runtimeNames=new Set(['public_review_act_grounded','public_flag_close','read_public_flag_queue_answered','read_member_allowance_command','read_member_allowance_page','read_authentication','read_current_context','read_action_proof','read_context','invite','read_invitation_context','disable','step_up_prerequisite','step_up_prerequisite_v2','read_owner_possession_context','read_independent_alert_readiness','authorize_alert_operation','release_alert_delivery','read_enrollment','read_team_page','read_audit_page','read_audit_page_v2','read_invitation_proof','read_issued_invitation','read_mutation_target','read_owner_recovery_installation','read_internal_funding_policy','read_internal_funding_policy_at','read_self_allowance_command','configure_internal_allowance','revoke_internal_allowance','list_publication_reviews','open_publication_review','record_publication_review_copy','decide_publication_review','list_threat_reports','count_unread_threat_reports','peek_threat_report_account','read_threat_report','decide_threat_report','hold_threat_report_email','read_team_room','read_team_limit_command','read_team_limit_page','set_team_limit','record_team_practice','grant_team_limit_partner','revoke_team_limit_partner','read_public_review_command','read_public_review','read_public_review_list','public_review_act','read_public_flag_queue','public_flag_dismiss']);
  // 0171 (the security review): staff's notice and alert loops, which the API drains only from its gated timers outside any request, are the
  // cross-account marker's alone, which only the system logins hold; so are the grant, the acceptance, the capability check, the owned key ceremony
  // and the alert user mapping, which the API's staff repository calls on its system login (X14). 0085's first ceremonies and 0140's team spend sum
  // are no role's, and 0085's hold question is the authorization runtime's (and its definers' owners') alone. 0112's release stays the runtime's.
  // 0245: the audit row of an hour asked by a key touch is written outside any request, so its read and its write are the marker's alone;
  // the member's ask and read are the API's billing role's (neither the runtime's nor the marker's), and root's take is no role's.
  const markerNames=new Set(['claim_allowance_notices','complete_allowance_notice','allowance_notice_user','threat_report_recipient_user','erase_due_threat_reports','claim_threat_report_alerts','complete_threat_report_alert','claim_team_limit_notices','complete_team_limit_notice','team_limit_notice_user','claim_public_review_notices','complete_public_review_notice','public_review_notice_user','claim_public_flag_notices','complete_public_flag_notice','public_flag_notice_user','authorize_action','accept','grant','begin_owned_webauthn','begin_owned_webauthn_v2','read_owned_webauthn_challenge','read_owned_webauthn_challenge_v2','fail_owned_webauthn','complete_owned_webauthn_registration','complete_owned_webauthn_registration_v2','complete_owned_webauthn_assertion','staff_read_owned_webauthn_key','read_alert_user_mapping','read_alert_key_mapping','claim_alert_delivery','settle_alert_delivery','read_alert_delivery_status','read_target_invitation_channel','read_tools_unlock_unalerted','record_tools_unlock_alert']);
  // 0184: the password and code check and the key registration's start, read and completion have `_v2` entry points with the grants of the
  // functions they stand beside; the operator's permit (arm_rekey) is the recovery capability's alone, and the permit's own tests are no role's.
  // 0186: the audit page beside 0150's goes where 0142's went (the runtime's); the preview buyers' yes-or-no, list and door are the API's
  // billing role's alone (debateai_billing_runtime), so neither the runtime role nor the marker holds them.
  // 0188: the Owner's list of asks to get back into an account and its door are the API's billing role's alone too.
  // 0172 (M7): the release before's door, the grounded one without the law, is no longer the runtime's; its overload with the law is.
  // 0174: nor is 0150's first door, which records no ground at all.
  const runtimeClosed=new Set(['staff.public_review_act_grounded(jsonb,uuid,jsonb,jsonb,jsonb,jsonb,jsonb)','staff.public_review_act(jsonb,uuid,jsonb,jsonb,jsonb,jsonb)']);
  for(const row of rows){expect(row.public,row.signature).toBe(false);expect(row.runtime,row.signature).toBe(runtimeNames.has(row.proname)&&!runtimeClosed.has(row.signature));expect(row.marker,row.signature).toBe(markerNames.has(row.proname));expect(row.recovery,row.signature).toBe(['prepare_owner_command','publish_independent_alert_readiness','revoke_independent_alert_readiness','install_owner_recovery_generation','prepare_owner_command_v2','read_owner_command','read_owner_receipts','read_owner_alert_metadata','authorize_owner_alert_operation','read_committed_owner_operation','commit_owner_command','arm_rekey'].includes(row.proname));if(row.nspname==='staff')expect(row.owner).toBe('debateai_staff_security_owner');}
  console.info('[STAFF_FUNCTION_ACL]',JSON.stringify(rows));
  const task7Names=['require_http_authority','http_delivery_state','read_enrollment','read_team_page','read_audit_page','read_invitation_proof','read_issued_invitation','read_mutation_target','read_target_invitation_channel'];
  const task7=(await database.pool.query(`SELECT p.oid::regprocedure::text AS signature,pg_get_userbyid(p.proowner) AS owner,
    p.prosecdef AS security_definer,p.proconfig AS settings,pg_get_functiondef(p.oid) AS definition,
    EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public,
    has_function_privilege('debateai_runtime',p.oid,'EXECUTE') AS runtime,
    has_function_privilege('debateai_staff_recovery',p.oid,'EXECUTE') AS recovery,
    has_function_privilege('debateai_authorization_runtime',p.oid,'EXECUTE') AS authorization,
    EXISTS(SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) a JOIN pg_roles r ON r.oid=a.grantee WHERE r.rolname='debateai_authorization_runtime' AND a.privilege_type='EXECUTE') AS explicit_authorization
    FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='staff' AND p.proname=ANY($1::text[]) ORDER BY signature`,[task7Names])).rows;
  expect(task7).toHaveLength(9);
  for (const fn of task7) {
    expect(fn.owner).toBe('debateai_staff_security_owner');expect(fn.security_definer).toBe(true);expect(fn.settings).toEqual(['search_path=pg_catalog']);
    expect(fn.public).toBe(false);expect(fn.recovery).toBe(false);expect(fn.authorization).toBe(fn.runtime);expect(fn.explicit_authorization).toBe(false);
  }
  expect((await database.pool.query("SELECT pg_has_role('debateai_authorization_runtime','debateai_runtime','MEMBER') AS inherited")).rows[0].inherited).toBe(true);
  console.info('[TASK7_SQL_CAPABILITIES]',JSON.stringify(task7));
  const denied=[['user','password_hash'],['user','email_ciphertext'],['session','token_hash'],['mfa_factor','secret_ciphertext'],['mfa_factor','public_key']];
  for(const [table,column] of denied)expect((await database.pool.query(`SELECT has_column_privilege('debateai_staff_security_owner',$1,$2,'SELECT') AS allowed`,['identity.'+(table==='user'?'"user"':table),column])).rows[0].allowed).toBe(false);
  expect((await database.pool.query(`SELECT has_table_privilege('debateai_staff_security_owner','identity.account_security_hold','DELETE') AS allowed`)).rows[0].allowed).toBe(false);
 });
 it('persists invitation verification only from a stored challenge with a live key and monotonic counter',async()=>{
  const owner=await staff(true),target=await account(),inv=await invite(owner,target),credential='fixture_'+randomUUID().replaceAll('-','');await passkey(target,credential);
  const challenge=(await database.pool.query('SELECT staff.begin_invitation_challenge($1,$2,$3,$4,$5) AS id',[target.userId,target.sessionId,inv.tokenHash,hash(randomUUID()),credential])).rows[0].id;
  await expect(database.pool.query('SELECT staff.complete_invitation_proof($1,$2,$3,$4,$5,$6,$7)',[challenge,target.userId,target.sessionId,credential,null,'localhost','https://localhost'])).rejects.toThrow('STAFF_CREDENTIAL_INVALID');
  const context=(await new PostgresStaffRepository(runtime).readInvitationContext({targetUserId:target.userId,ordinarySessionId:target.sessionId,invitationTokenHash:inv.tokenHash}))!;
  // 0171 took 0085's ceremony back from every role (packages/db no longer offers its wrapper): 0094's owned assertion completes it as its owner.
  const proof=(await database.pool.query('SELECT staff.complete_invitation_proof($1,$2,$3,$4,$5::bigint,$6,$7) AS value',[challenge,context.targetUserId,context.ordinarySessionId,credential,1,'localhost','https://localhost'])).rows[0].value;
  expect(proof.context.invitationId).toBe(inv.invitationId);expect(Number.isFinite(Date.parse(proof.verifiedAt))).toBe(true);
  await expect(database.pool.query('SELECT staff.complete_invitation_proof($1,$2,$3,$4,$5,$6,$7)',[challenge,target.userId,target.sessionId,credential,2,'localhost','https://localhost'])).rejects.toThrow('STAFF_CEREMONY_INVALID');
  const again=(await database.pool.query('SELECT staff.begin_invitation_challenge($1,$2,$3,$4,$5) AS id',[target.userId,target.sessionId,inv.tokenHash,hash(randomUUID()),credential])).rows[0].id;
  await expect(database.pool.query('SELECT staff.complete_invitation_proof($1,$2,$3,$4,$5,$6,$7)',[again,target.userId,target.sessionId,credential,1,'localhost','https://localhost'])).rejects.toThrow('STAFF_CREDENTIAL_INVALID');
 });
 it('permits only live JIT prepare and two fixed Owner keys, without designation',async()=>{
  const owner=await staff(true),target=await account(),keys=['fixed_'+randomUUID().replaceAll('-',''),'fixed_'+randomUUID().replaceAll('-','')];for(const key of keys)await passkey(target,key);
  const url=new URL(database.connectionString);url.username='debateai_prod_staff_recovery';url.password='fixture-recovery-only';
  await database.pool.query(`ALTER ROLE debateai_prod_staff_recovery PASSWORD 'fixture-recovery-only' VALID UNTIL '-infinity'`);const recovery=createPool(url.toString());
  const op=randomUUID(),nonce=hash(op);
  try {
   await expect(recovery.query('SELECT staff.prepare_owner_command($1,$2,$3,$4,$5,$6)',['RECOVER_OWNER',target.userId,owner.userId,keys,op,nonce])).rejects.toThrow('password authentication failed');
   await database.pool.query(`ALTER ROLE debateai_prod_staff_recovery VALID UNTIL '${new Date(Date.now()+240000).toISOString()}'`);
   const connected=await recovery.connect();
   try {
    await database.pool.query("ALTER ROLE debateai_prod_staff_recovery VALID UNTIL '-infinity'");
    await expect(connected.query('SELECT staff.prepare_owner_command($1,$2,$3,$4,$5,$6)',['RECOVER_OWNER',target.userId,owner.userId,keys,op,nonce])).rejects.toThrow('STAFF_RECOVERY_JIT_REQUIRED');
    await database.pool.query(`ALTER ROLE debateai_prod_staff_recovery VALID UNTIL '${new Date(Date.now()+240000).toISOString()}'`);
   } finally {connected.release();}
   await expect(recovery.query('SELECT * FROM staff.owner_command')).rejects.toMatchObject({code:'42501'});
   const barrier=await database.pool.connect();
   try {
    await barrier.query('BEGIN');await barrier.query('SELECT identity.lock_security_subjects($1::uuid[])',[[target.userId,owner.userId]]);
    await database.pool.query(`ALTER ROLE debateai_prod_staff_recovery VALID UNTIL '${new Date(Date.now()+300).toISOString()}'`);
    const delayed=recovery.query('SELECT staff.prepare_owner_command($1,$2,$3,$4,$5,$6)',['RECOVER_OWNER',target.userId,owner.userId,keys,randomUUID(),hash(randomUUID())]);
    const rejected=expect(delayed).rejects.toThrow('STAFF_RECOVERY_JIT_REQUIRED');await pending(delayed);await new Promise(resolve=>setTimeout(resolve,400));
    await barrier.query('COMMIT');await rejected;
   } finally {await barrier.query('ROLLBACK');barrier.release();}
   await database.pool.query(`ALTER ROLE debateai_prod_staff_recovery VALID UNTIL '${new Date(Date.now()+240000).toISOString()}'`);
   const command=await prepareOwnerRecoveryFixture(database.pool,recovery,{purpose:'RECOVER_OWNER',targetUserId:target.userId,previousUserId:owner.userId,credentialIds:keys,operationId:op,nonceHash:nonce}) as {commandId:string};
   const r=await prerequisite(target,'OWNER_POSSESSION',command.commandId,nonce);
   await expect(database.pool.query('SELECT staff.begin_registration_challenge($1,$2,$3,$4)',[target.userId,target.sessionId,r.handle,hash(randomUUID())])).rejects.toThrow('STAFF_PREREQUISITE_INVALID');
   for(const key of keys){
    const challenge=(await database.pool.query('SELECT staff.begin_owner_possession_challenge($1,$2,$3,$4,$5,$6,$7) AS id',[target.userId,target.sessionId,command.commandId,nonce,key,r.handle,hash(randomUUID())])).rows[0].id;
    await database.pool.query('SELECT staff.complete_owner_possession($1,$2,$3,$4,$5,$6,$7)',[challenge,target.userId,target.sessionId,key,1,'localhost','https://localhost']);
    await expect(database.pool.query('SELECT staff.begin_owner_possession_challenge($1,$2,$3,$4,$5,$6,$7)',[target.userId,target.sessionId,command.commandId,nonce,key,r.handle,hash(randomUUID())])).rejects.toMatchObject({code:'23505'});
   }
   expect((await database.pool.query('SELECT count(*)::int AS n FROM staff.owner_possession_receipt WHERE command_id=$1',[command.commandId])).rows[0].n).toBe(2);
   expect((await database.pool.query('SELECT count(*)::int AS n FROM staff.owner_designation d JOIN staff.subject s USING(staff_id) WHERE s.user_id=$1',[target.userId])).rows[0].n).toBe(0);
   await expect(runtime.query('SELECT staff.prepare_owner_command($1::jsonb)',[{verified:true,command,receipts:keys}])).rejects.toMatchObject({code:'42883'});
  } finally {await recovery.end();await database.pool.query(`ALTER ROLE debateai_prod_staff_recovery PASSWORD NULL VALID UNTIL '-infinity'`);}
 });
});

it('returns the original grant receipt for identical operation retry and rejects changed retries',async()=>{
 const owner=await staff(true),target=await staff(),p=await proof(owner,'TEAM_GRANT',target.staffId);
 const sql='SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb) AS value';
 const values=[owner.context,p.proofId,p.binding,target.staffId,['AUDIT_READ'],p.operationId,{code:'GRANT_CHANGE'},await alertFor(p.operationId,'GRANT')];
 const first=(await system.query(sql,values)).rows[0].value;expect((await system.query(sql,values)).rows[0].value).toEqual(first);
 await expect(system.query(sql,[...values.slice(0,4),['TEAM_READ'],...values.slice(5)])).rejects.toThrow('STAFF_OPERATION_CONFLICT');
 expect((await database.pool.query('SELECT grant_revision FROM staff.subject WHERE staff_id=$1',[target.staffId])).rows[0].grant_revision).toBe('1');
});
it('verification lock order allows a subject owner to enter T9 while a verification callback waits',async()=>{
 const a=await account(),token=hash(randomUUID());
 await database.pool.query(`INSERT INTO identity.verification_token_credential(token_hash,channel_binding_id,issued_at,expires_at) SELECT $1,channel_binding_id,now(),now()+interval '1 hour' FROM identity.channel_binding WHERE user_id=$2 AND channel_type='email'`,[token,a.userId]);
 const subject=await database.pool.connect(),verification=await database.pool.connect();
 const source={ipArgon2id:'argon2id-audit:v1:'+'0'.repeat(64),userAgentArgon2id:'argon2id-audit:v1:'+'1'.repeat(64)};
 try {
  await subject.query('BEGIN');await subject.query("SET LOCAL deadlock_timeout='100ms'");await subject.query('SELECT identity.lock_security_subjects($1::uuid[])',[[a.userId]]);
  await verification.query('BEGIN');await verification.query("SET LOCAL deadlock_timeout='100ms'");await verification.query('SELECT identity.begin_runtime_audit_attempt()');
  const pid=(await verification.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const waiting=verification.query('SELECT identity.consume_verification_with_audit($1,clock_timestamp(),$2::jsonb)',[token,source]).then(result=>({result,error:null}),error=>({result:null,error}));
  let barrier=false;
  for(let attempt=0;attempt<200;attempt++){
   barrier=(await database.pool.query(`SELECT wait_event='advisory' AND cardinality(pg_blocking_pids(pid))>0 AS waiting FROM pg_stat_activity WHERE pid=$1`,[pid])).rows[0]?.waiting===true;
   if(barrier)break;await new Promise(resolve=>setTimeout(resolve,10));
  }
  expect(barrier).toBe(true);
  const entered=await subject.query('SELECT * FROM identity.lock_account_t9_internal($1,true)',[a.userId]).then(result=>({result,error:null}),error=>({result:null,error}));
  await subject.query(entered.error?'ROLLBACK':'COMMIT');
  const completed=await waiting;
  console.info('[STAFF_VERIFICATION_LOCK_ORDER]',JSON.stringify({subjectError:entered.error?.code,verificationError:completed.error?.code}));
  expect(entered.error).toBeNull();expect(completed.error).toBeNull();
  await verification.query('COMMIT');
 } finally {await subject.query('ROLLBACK');await verification.query('ROLLBACK');subject.release();verification.release();}
});

it('rechecks prerequisite SQL expiry after waiting on a subject barrier',async()=>{
 const target=await account(),r=await prerequisite(target),barrier=await database.pool.connect();
 try {
  await barrier.query('BEGIN');await barrier.query('SELECT identity.lock_security_subjects($1::uuid[])',[[target.userId]]);
  await database.pool.query("UPDATE staff.prerequisite_receipt SET expires_at=clock_timestamp()+interval '100 milliseconds' WHERE receipt_id=$1",[r.value.receiptId]);
  const operation=database.pool.query('SELECT staff.begin_registration_challenge($1,$2,$3,$4)',[target.userId,target.sessionId,r.handle,hash(randomUUID())]);const rejected=expect(operation).rejects.toThrow('STAFF_PREREQUISITE_INVALID');
  await pending(operation);await new Promise(resolve=>setTimeout(resolve,120));await barrier.query('COMMIT');await rejected;
 } finally {await barrier.query('ROLLBACK');barrier.release();}
});
it('rolls back invitation and acceptance state on actual audit insert failure',async()=>{
 const owner=await staff(true),target=await account(),inv=await invite(owner,target),p=await invitationProof(inv.invitationId,target),another=await account(),inviteProof=await proof(owner,'TEAM_INVITE',another.userId),acceptOp=randomUUID();
 await database.pool.query(`CREATE FUNCTION public.staff_audit_insert_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture-audit-insert-failure'; END $$; CREATE TRIGGER staff_audit_insert_fail BEFORE INSERT ON staff.audit_event FOR EACH ROW EXECUTE FUNCTION public.staff_audit_insert_fail()`);
 try {
  await expect(runtime.query('SELECT staff.invite($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8,$9::jsonb,$10::jsonb)',[owner.context,inviteProof.proofId,inviteProof.binding,another.userId,['TEAM_READ'],inviteProof.operationId,{code:'TEAM_ONBOARDING'},hash(randomUUID()),await alertFor(inviteProof.operationId,'INVITE'),{schema:'staff-invitation-delivery-v1',operationId:inviteProof.operationId,envelope}])).rejects.toThrow('fixture-audit-insert-failure');
  await expect(system.query('SELECT staff.accept($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[inv.invitationId,target.userId,target.sessionId,p,{operationId:acceptOp,reason:{code:'TEAM_ONBOARDING'}},await alertFor(acceptOp,'ACCEPT')])).rejects.toThrow('fixture-audit-insert-failure');
  expect((await database.pool.query('SELECT count(*)::int AS n FROM staff.invitation WHERE operation_id=$1',[inviteProof.operationId])).rows[0].n).toBe(0);
  expect((await database.pool.query('SELECT count(*)::int AS n FROM staff.subject WHERE user_id=$1',[target.userId])).rows[0].n).toBe(0);
  expect((await database.pool.query('SELECT consumed_at FROM staff.invitation WHERE invitation_id=$1',[inv.invitationId])).rows[0].consumed_at).toBeNull();
  expect((await database.pool.query('SELECT consumed_at FROM staff.invitation_proof WHERE proof_id=$1',[p])).rows[0].consumed_at).toBeNull();
 } finally {await database.pool.query('DROP TRIGGER staff_audit_insert_fail ON staff.audit_event;DROP FUNCTION public.staff_audit_insert_fail()');}
});
it('rolls back an already-inserted audit event when the database outbox insert fails',async()=>{
 const owner=await staff(true),target=await staff(),p=await proof(owner,'TEAM_GRANT',target.staffId);
 await database.pool.query(`CREATE FUNCTION public.staff_outbox_insert_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture-outbox-insert-failure'; END $$; CREATE TRIGGER staff_outbox_insert_fail BEFORE INSERT ON staff.alert_outbox FOR EACH ROW EXECUTE FUNCTION public.staff_outbox_insert_fail()`);
 try {
  await expect(system.query('SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,p.binding,target.staffId,['AUDIT_READ'],p.operationId,{code:'GRANT_CHANGE'},await alertFor(p.operationId,'GRANT')])).rejects.toThrow('fixture-outbox-insert-failure');
  expect((await database.pool.query('SELECT count(*)::int AS n FROM staff.audit_event WHERE operation_id=$1',[p.operationId])).rows[0].n).toBe(0);
  expect((await database.pool.query('SELECT grant_revision FROM staff.subject WHERE staff_id=$1',[target.staffId])).rows[0].grant_revision).toBe('0');
  expect((await database.pool.query('SELECT consumed_at FROM staff.action_proof WHERE proof_id=$1',[p.proofId])).rows[0].consumed_at).toBeNull();
 } finally {await database.pool.query('DROP TRIGGER staff_outbox_insert_fail ON staff.alert_outbox;DROP FUNCTION public.staff_outbox_insert_fail()');}
});
it('governed erasure cascades invitations and severs mapping while fixture alert ciphertext becomes keyless',async()=>{
 const owner=await staff(true),target=await account(),inv=await invite(owner,target),proofId=await invitationProof(inv.invitationId,target),op=randomUUID();
 const root=await mkdtemp(join(tmpdir(),'staff-erasure-fixture-')),kek=loadKek(generateDek()),users=new FileUserDekStore(root,kek),dek=generateDek();
 const auditToken=(await database.pool.query('SELECT audit_token FROM identity."user" WHERE user_id=$1',[target.userId])).rows[0].audit_token as string;
 const aad:AeadAad=['staff','alert_outbox.encrypted_payload',op,'run:none',auditToken,'staff-alert-dek:'+auditToken,'1'];
 try {
  await users.store(target.userId,dek);const encrypted=encrypt(dek,Buffer.from('fixture metadata alert'),aad);dek.fill(0);
  await authorizeStaffAlertFixture(database.pool,op);await system.query('SELECT staff.accept($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[inv.invitationId,target.userId,target.sessionId,proofId,{operationId:op,reason:{code:'TEAM_ONBOARDING'}},{schema:'staff-alert-v1',event:'ACCEPT',operationId:op,envelope:encrypted}]);
  const stored=(await database.pool.query('SELECT o.key_ref,o.encrypted_payload FROM staff.alert_outbox o JOIN staff.audit_event a USING(event_id) WHERE a.operation_id=$1',[op])).rows[0];
  expect(stored.key_ref).toBe(auditToken);const readable=await users.load(target.userId);expect(decrypt(readable,stored.encrypted_payload,aad).toString()).toBe('fixture metadata alert');readable.fill(0);
  const erasure=randomUUID();await database.pool.query("INSERT INTO identity.account_erasure_request(erasure_id,user_id,requested_at,execute_at) VALUES($1,$2,clock_timestamp()-interval '2 seconds',clock_timestamp()-interval '1 second')",[erasure,target.userId]);
  expect((await withMailLocale(database.pool, 'en', (c) => c.query("SELECT identity.prepare_account_erasure($1,'{}','{}','{}') AS result",[erasure]))).rows[0].result).toBe('PREPARED');
  const notifications=(await database.pool.query('SELECT * FROM identity.claim_account_erasure_notifications(10)')).rows;
  for(const notification of notifications){expect(notification.erasure_id).toBe(erasure);expect((await database.pool.query('SELECT identity.ack_account_erasure_notification($1,$2) AS done',[notification.message_id,notification.claim_token])).rows[0].done).toBe(true);}
  expect(await users.destroy(target.userId)).toBe('DESTROYED');const cleanup=(await database.pool.query('SELECT clock_timestamp() AS time')).rows[0].time;
  expect((await database.pool.query('SELECT identity.finalize_account_erasure($1,$2,clock_timestamp(),0,0,1,0) AS result',[erasure,cleanup])).rows[0].result).toBe('COMMITTED');
  await expect(users.load(target.userId)).rejects.toThrow();
  expect((await database.pool.query('SELECT user_id,state FROM staff.subject WHERE staff_id=(SELECT subject_staff_id FROM staff.audit_event WHERE operation_id=$1)',[op])).rows[0]).toEqual({user_id:null,state:'ERASED'});
  expect((await database.pool.query('SELECT count(*)::int AS n FROM staff.invitation WHERE target_user_id=$1',[target.userId])).rows[0].n).toBe(0);
  expect((await database.pool.query('SELECT count(*)::int AS n FROM identity."user" WHERE audit_token=$1',[auditToken])).rows[0].n).toBe(0);
  const retained=(await database.pool.query('SELECT o.* FROM staff.alert_outbox o JOIN staff.audit_event a USING(event_id) WHERE a.operation_id=$1',[op])).rows[0];expect(JSON.stringify(retained)).not.toContain(target.userId);expect(retained.encrypted_payload).toEqual(encrypted);
 } finally {dek.fill(0);destroyKek(kek);await rm(root,{recursive:true,force:true});}
});
it('refuses compromise self-disable without consuming proof or holding the actor',async()=>{
 const owner=await staff(true),p=await proof(owner,'EMERGENCY_DISABLE',owner.staffId);
 await expect(runtime.query('SELECT staff.disable($1::jsonb,$2,$3::jsonb,$4,$5,$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,p.binding,owner.staffId,'COMPROMISE',p.operationId,{code:'SECURITY_RESPONSE'},await alertFor(p.operationId,'DISABLE')])).rejects.toThrow('STAFF_SELF_DISABLE_FORBIDDEN');
 expect((await database.pool.query('SELECT state FROM staff.subject WHERE staff_id=$1',[owner.staffId])).rows[0].state).toBe('ACTIVE');
 expect((await database.pool.query('SELECT consumed_at FROM staff.action_proof WHERE proof_id=$1',[p.proofId])).rows[0].consumed_at).toBeNull();
});
it('rejects null and string revisions even when a malformed persisted binding matches',async()=>{
 for(const revision of [null,'0']) {
  const owner=await staff(true),target=await staff(),p=await proof(owner,'TEAM_GRANT',target.staffId),binding={...p.binding,expectedRevision:revision};
  await database.pool.query('UPDATE staff.action_proof SET binding=$1 WHERE proof_id=$2',[binding,p.proofId]);
  await expect(system.query('SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,binding,target.staffId,['AUDIT_READ'],p.operationId,{code:'GRANT_CHANGE'},await alertFor(p.operationId,'GRANT')])).rejects.toThrow('STAFF_REVISION_INVALID');
  expect((await database.pool.query('SELECT grant_revision FROM staff.subject WHERE staff_id=$1',[target.staffId])).rows[0].grant_revision).toBe('0');
 }
});
it('replays business operations with regenerated bearer, proof and real encrypted envelopes',async()=>{
 const owner=await staff(true),target=await account(),p=await proof(owner,'TEAM_INVITE',target.userId),dek=generateDek();
 const encryptIntent=(op:string)=>encrypt(dek,Buffer.from('fixture intent'),['staff','outbox',op,'run:none',owner.staffId,'fixture-alert-key','1']);
 const sql='SELECT staff.invite($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8,$9::jsonb,$10::jsonb) AS value';
 const values=[owner.context,p.proofId,p.binding,target.userId,['TEAM_READ'],p.operationId,{code:'TEAM_ONBOARDING'},hash(randomUUID()),{schema:'staff-alert-v1',event:'INVITE',operationId:p.operationId,envelope:encryptIntent(p.operationId)},{schema:'staff-invitation-delivery-v1',operationId:p.operationId,envelope:encryptIntent(p.operationId)}];
 try {
  const first=(await runtime.query(sql,values)).rows[0].value;
  const retry=[...values.slice(0,7),hash(randomUUID()),{schema:'staff-alert-v1',event:'INVITE',operationId:p.operationId,envelope:encryptIntent(p.operationId)},{schema:'staff-invitation-delivery-v1',operationId:p.operationId,envelope:encryptIntent(p.operationId)}];
  expect((await runtime.query(sql,retry)).rows[0].value).toEqual(first);
  expect((await database.pool.query('SELECT count(*)::int AS n FROM staff.invitation WHERE operation_id=$1',[p.operationId])).rows[0].n).toBe(1);
  expect((await database.pool.query('SELECT count(*)::int AS n FROM staff.alert_outbox o JOIN staff.audit_event a USING(event_id) WHERE a.operation_id=$1',[p.operationId])).rows[0].n).toBe(2);
  const delegated=await staff(),g=await proof(owner,'TEAM_GRANT',delegated.staffId),grantSql='SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb) AS value';
  const grantValues=[owner.context,g.proofId,g.binding,delegated.staffId,['AUDIT_READ'],g.operationId,{code:'GRANT_CHANGE'},{schema:'staff-alert-v1',event:'GRANT',operationId:g.operationId,envelope:encryptIntent(g.operationId)}];
  const granted=(await system.query(grantSql,grantValues)).rows[0].value,newProof=await proof(owner,'TEAM_GRANT',delegated.staffId);
  await database.pool.query('UPDATE staff.action_proof SET binding=$1 WHERE proof_id=$2',[g.binding,newProof.proofId]);
  expect((await system.query(grantSql,[owner.context,newProof.proofId,...grantValues.slice(2,7),{schema:'staff-alert-v1',event:'GRANT',operationId:g.operationId,envelope:encryptIntent(g.operationId)}])).rows[0].value).toEqual(granted);
 } finally {dek.fill(0);}
});

it('reads a security hold through the exported session adapter and fails closed for an erased account',async()=>{
 const a=await account(),reader=new PostgresSessionRepository(authorization,{hashSourceIp:async()=>'',hashUserAgent:async()=>''} as unknown as AuditContextHasher);
 expect(await reader.readAccountSecurityHold(a.userId)).toBe(false);await database.pool.query('INSERT INTO identity.account_security_hold(user_id,held) VALUES($1,true)',[a.userId]);expect(await reader.readAccountSecurityHold(a.userId)).toBe(true);
 expect(await reader.readAccountSecurityHold(randomUUID())).toBe(true);
});
it('locks a known duplicate account before registration INSERT reaches any channel row lock',async()=>{
 const existing=await account(),proposed=randomUUID(),blind=createHash('sha256').update(existing.userId).digest(),first=await database.pool.connect(),second=await runtime.connect();
 const source={ipArgon2id:'argon2id-audit:v1:'+'0'.repeat(64),userAgentArgon2id:'argon2id-audit:v1:'+'1'.repeat(64)};
 const sql="SELECT * FROM identity.create_pending_account_reserved_with_audit($1,$2,'{}','{}','fixture-password',$3,clock_timestamp(),clock_timestamp(),$4,3600000::bigint,$5::jsonb,'{}'::jsonb,'manual','unverified',clock_timestamp())";
 // Preserve the original one-hour verification-token validity; this TTL is not a dispatch reservation.
 let firstOpen=false,secondOpen=false;
 try {
  await first.query('BEGIN');firstOpen=true;await first.query('SELECT identity.lock_security_subjects($1::uuid[])',[[existing.userId]]);
  await second.query('BEGIN');secondOpen=true;await second.query('SELECT identity.begin_runtime_audit_attempt()');
  const pid=(await second.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const duplicate=second.query(sql,[proposed,blind,proposed,hash(proposed),source]);await pending(duplicate);
  expect((await database.pool.query("SELECT wait_event FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0].wait_event).toBe('advisory');
  await first.query('SELECT * FROM identity.lock_account_t9_internal($1,false)',[existing.userId]);await first.query('COMMIT');firstOpen=false;
  expect((await duplicate).rows[0].status).toBe('EMAIL_DUPLICATE');await second.query('COMMIT');secondOpen=false;
  expect((await database.pool.query('SELECT count(*)::int AS n FROM identity."user" WHERE user_id=$1',[proposed])).rows[0].n).toBe(0);
 } finally {try{if(firstOpen)await first.query('ROLLBACK');}finally{first.release();try{if(secondOpen)await second.query('ROLLBACK');}finally{second.release();}}}
});
it('serializes concurrent new registration through INSERT uniqueness without retaining a committed duplicate row lock',async()=>{
 const one=randomUUID(),two=randomUUID(),blind=createHash('sha256').update(randomUUID()).digest(),first=await database.pool.connect(),second=await runtime.connect();
 const source={ipArgon2id:'argon2id-audit:v1:'+'0'.repeat(64),userAgentArgon2id:'argon2id-audit:v1:'+'1'.repeat(64)};
 const sql="SELECT * FROM identity.create_pending_account_reserved_with_audit($1,$2,'{}','{}','fixture-password',$3,clock_timestamp(),clock_timestamp(),$4,3600000::bigint,$5::jsonb,'{}'::jsonb,'manual','unverified',clock_timestamp())";
 // Preserve the original one-hour verification-token validity; this TTL is not a dispatch reservation.
 let firstOpen=false,secondOpen=false;
 try {
  await first.query('BEGIN');firstOpen=true;await first.query('SELECT identity.begin_runtime_audit_attempt()');await first.query(sql,[one,blind,one,hash(one),source]);
  await second.query('BEGIN');secondOpen=true;await second.query('SELECT identity.begin_runtime_audit_attempt()');const pid=(await second.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const duplicate=second.query(sql,[two,blind,two,hash(two),source]);await pending(duplicate);
  expect((await database.pool.query('SELECT wait_event FROM pg_stat_activity WHERE pid=$1',[pid])).rows[0].wait_event).toBe('transactionid');
  await first.query('SELECT * FROM identity.lock_account_t9_internal($1,false)',[one]);await first.query('COMMIT');firstOpen=false;
  expect((await duplicate).rows[0].status).toBe('EMAIL_DUPLICATE');await second.query('COMMIT');secondOpen=false;
  expect((await database.pool.query('SELECT count(*)::int AS n FROM identity."user" WHERE email_blind_index=$1',[blind])).rows[0].n).toBe(1);
 } finally {try{if(firstOpen)await first.query('ROLLBACK');}finally{first.release();try{if(secondOpen)await second.query('ROLLBACK');}finally{second.release();}}}
});
it('requires live OWNER designation even for malformed delegated rows carrying Owner capabilities',async()=>{
 const actor=await staff(),capabilities=['TEAM_READ','TEAM_INVITE','TEAM_GRANT','TEAM_DISABLE','AUDIT_READ','EMERGENCY_DISABLE'];
 await database.pool.query('UPDATE staff.subject SET capabilities=$1 WHERE staff_id=$2',[capabilities,actor.staffId]);const context={...actor.context,capabilities};
 for(const capability of ['TEAM_INVITE','TEAM_GRANT','TEAM_DISABLE'])expect((await system.query('SELECT staff.authorize_action($1::jsonb,$2) AS allowed',[context,capability])).rows[0].allowed).toBe(false);
});
it('invalidates an invitation when its issuing Owner designation disappears without an epoch change',async()=>{
 const owner=await staff(true),target=await account(),inv=await invite(owner,target),p=await invitationProof(inv.invitationId,target),credential='issuer_'+randomUUID().replaceAll('-','');await passkey(target,credential);
 const challenge=(await database.pool.query('SELECT staff.begin_invitation_challenge($1,$2,$3,$4,$5) AS id',[target.userId,target.sessionId,inv.tokenHash,hash(randomUUID()),credential])).rows[0].id;
 await database.pool.query('UPDATE staff.owner_designation SET active=false WHERE staff_id=$1',[owner.staffId]);
 expect((await runtime.query('SELECT staff.read_invitation_context($1,$2,$3) AS context',[target.userId,target.sessionId,inv.tokenHash])).rows[0].context).toBeNull();
 await expect(system.query('SELECT staff.accept($1,$2,$3,$4,$5::jsonb,$6::jsonb)',[inv.invitationId,target.userId,target.sessionId,p,{operationId:randomUUID(),reason:{code:'TEAM_ONBOARDING'}},{}])).rejects.toThrow('STAFF_INVITATION_INVALID');
 await expect(database.pool.query('SELECT staff.complete_invitation_proof($1,$2,$3,$4,$5,$6,$7)',[challenge,target.userId,target.sessionId,credential,1,'localhost','https://localhost'])).rejects.toThrow('STAFF_INVITATION_INVALID');
 expect((await database.pool.query('SELECT signature_counter FROM identity.mfa_factor WHERE user_id=$1 AND credential_id=$2',[target.userId,credential])).rows[0].signature_counter).toBe('0');
});
it('persistent authority requires both verified email and an active verified TOTP factor',async()=>{
 const actor=await staff();await withMailLocale(database.pool, 'en', (c) => c.query("UPDATE identity.mfa_factor SET state='revoked',revoked_at=clock_timestamp() WHERE mfa_factor_id=$1",[actor.factorId]));
 expect((await runtime.query('SELECT staff.read_context($1,$2,$3) AS context',[actor.userId,actor.sessionId,actor.tokenHash])).rows[0].context).toBeNull();
 const another=await staff();await database.pool.query("UPDATE identity.channel_binding SET state='revoked' WHERE user_id=$1 AND channel_type='email'",[another.userId]);
 expect((await runtime.query('SELECT staff.read_context($1,$2,$3) AS context',[another.userId,another.sessionId,another.tokenHash])).rows[0].context).toBeNull();
});

it('allows unrelated security subjects to progress independently',async()=>{
 const unrelated=await account(),owner=await staff(true),target=await staff(),p=await proof(owner,'TEAM_GRANT',target.staffId),barrier=await database.pool.connect();
 try {
  await barrier.query('BEGIN');await barrier.query('SELECT identity.lock_security_subjects($1::uuid[])',[[unrelated.userId]]);
  const operation=system.query('SELECT staff.grant($1::jsonb,$2,$3::jsonb,$4,$5::text[],$6,$7::jsonb,$8::jsonb)',[owner.context,p.proofId,p.binding,target.staffId,['AUDIT_READ'],p.operationId,{code:'GRANT_CHANGE'},await alertFor(p.operationId,'GRANT')]);
  expect(await Promise.race([operation.then(()=>true),new Promise(resolve=>setTimeout(()=>resolve(false),500))])).toBe(true);
 } finally {await barrier.query('ROLLBACK');barrier.release();}
});
