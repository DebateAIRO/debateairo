-- 0252 · The help chat saves its conversations, encrypted (migrations/lineage/README.md "The help chat's saved conversations (0252)").
--
-- Plain words. The help chat answers one message at a time and, since 0129, kept nothing. From this step it saves each
-- conversation: what the person wrote (with the passwords, codes and keys the API's filter recognises masked) and what the chat
-- showed back. Both are sealed by the API under a key of the conversation's own, and that key is kept only wrapped under the
-- support master key, so the database never holds a readable word or a usable key. Nothing about a message the chat answered
-- with help numbers is saved, not even that it happened, and nothing is saved for a message refused before the chat admits it.
--
-- A conversation is kept 12 months from its last message; then it goes, with its key and its turns. The period is fixed in
-- support_chat.expire_due below, not read from a setting, so it cannot be set to "keep". A signed-in conversation belongs to the
-- account (owner_ref) and goes when the account is closed; a signed-out one belongs to no account and is never joined to one. A
-- conversation is saved only while its account is active, and its account's row is held while it is saved, so an account's
-- closing (which first marks it suspended) cannot cross a save; the daily pass also deletes any conversation whose account is
-- gone (support_chat.erase_orphans), for one left by a release that does not know this schema. An operator deletes one account's
-- conversations, or one conversation by its id or reference, on request (support_chat.erase_by_operator), and each such deletion
-- is written in support_chat.erasure_audit: who ran it, when, which account or conversation, and how many; never a word.
--
-- Who may read one: the Owner, and each team member the Owner gave "may read help chats" on the Team page during the Owner's
-- current designation (staff.help_chat_reader; it lapses when the member is disabled and whenever the designation changes), the
-- same rule as 0235's AI work but a permission of its own. Every opening is written in the staff audit trail (the existing GRANT
-- event, reason SECURITY_RESPONSE, reference `help-chat-read:<conversation id>`, with the independent alert) before the sealed
-- turns are handed out; the API then opens them and asks the database again before it shows anything.
--
--   support_chat.conversation        one row per conversation: the digest of its token (the browser holds the token), whose
--                                    account (or none), its language, when it started, when its last message came and how
--                                    many turns it has (at most 400; above that the API starts a new conversation).
--   support_chat.conversation_key    the conversation's data key, wrapped under the support master key (61 bytes, version 1).
--   support_chat.turn                one row per turn: who (the person or the helper), how the message was answered, when, and
--                                    the sealed text. A turn is never changed.
--   support_chat.erasure_audit       one row per operator deletion: when, the operating-system user who ran it, the account's
--                                    owner reference or the conversation's id, and how many conversations went. Never changed.
--   staff.help_chat_reader           the team members the Owner gave "may read help chats", and when it was taken back.
--
-- The schema support_chat is new and reached only through its functions: no login holds a privilege on any of its tables. The
-- schema `support` and its grants do not change, so the release before still passes its own check of the support login.
--   support_chat.resolve / append / expire_due / erase_orphans / erase_owner / live_owner_count / erase_by_operator /
--   list_wrapped_keys / replace_wrapped_key / assert_key_coverage
--                                on the API's support login (debateai_support): saving, the daily deletion, account closing,
--                                the operator's deletion on request (support:shred), the master key's rotation and the boot check.
--   support_chat.list_internal / hold_internal / sealed_internal    for the staff owner's doors below.
--   support_chat.export_internal                                     for the person's data export below.
--   staff.read_help_chats, open_help_chat, confirm_help_chat, read_help_chat_readers, change_help_chat_reader
--                                on the API's billing role, as 0235's doors.
--   identity.read_data_export_help_chats(export, worker)            on the export worker, behind 0128's lease gate.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          a new schema, five new tables and twenty-two new functions; nothing older is altered, dropped, renamed,
--                   revoked or replaced, grants are given only on the new objects, and no CHECK of an earlier table is widened:
--                   the audit rows use 0085's existing event GRANT with the reasons SECURITY_RESPONSE and GRANT_CHANGE, as
--                   0235's do.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: CREATE SCHEMA / TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no
-- earlier migration defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own tables, core.install_truncate_guard
-- (idempotent, 0056).

CREATE SCHEMA IF NOT EXISTS support_chat;

CREATE TABLE IF NOT EXISTS support_chat.conversation (
 conversation_id uuid PRIMARY KEY,
 -- The purpose-labelled SHA-256 of the token the browser holds (apps/api/src/support/session.ts hashSupportCapability).
 token_sha256 char(64) NOT NULL UNIQUE CHECK(token_sha256 ~ '^[0-9a-f]{64}$'),
 -- The account's owner reference when the person was signed in; null for a signed-out conversation, which stays null.
 owner_ref uuid,
 language text NOT NULL CHECK(language IN(
  'bg','hr','cs','da','nl','en','et','fi','fr','de','el','hu','ga','it','lv','lt',
  'mt','pl','pt','ro','ru','sk','sl','es','sv','uk','zh','hi','id','ja','ko','vi',
  'ar','he','tr')),
 started_at timestamptz NOT NULL,
 last_message_at timestamptz NOT NULL,
 turn_count integer NOT NULL CHECK(turn_count BETWEEN 0 AND 400),
 CHECK(last_message_at>=started_at)
);
CREATE INDEX IF NOT EXISTS help_chat_conversation_last_message ON support_chat.conversation(last_message_at);
CREATE INDEX IF NOT EXISTS help_chat_conversation_owner ON support_chat.conversation(owner_ref) WHERE owner_ref IS NOT NULL;

CREATE TABLE IF NOT EXISTS support_chat.conversation_key (
 conversation_id uuid PRIMARY KEY REFERENCES support_chat.conversation ON DELETE CASCADE,
 wrapped_key bytea NOT NULL CHECK(octet_length(wrapped_key)=61 AND get_byte(wrapped_key,0)=1),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE IF NOT EXISTS support_chat.turn (
 turn_id uuid PRIMARY KEY,
 conversation_id uuid NOT NULL REFERENCES support_chat.conversation ON DELETE CASCADE,
 seq integer NOT NULL CHECK(seq BETWEEN 1 AND 400),
 role text NOT NULL CHECK(role IN('person','helper')),
 -- How the person's message was answered; both turns of one exchange carry it. CRISIS is not among them: a message the chat
 -- answered with help numbers is never saved.
 outcome text NOT NULL CHECK(outcome IN('ANSWER_GROUNDED','NO_SOURCE','OFF_TOPIC','THREAT','REFUSE_SAFETY','REFUSE_ZONE',
  'REFUSE_INJECTION','ANSWER_INCIDENT','NO_INCIDENT','DEGRADED','DISABLED','RATE_LIMITED')),
 at timestamptz NOT NULL,
 -- The support content envelope (apps/api/src/support/keys.ts): version byte 2, nonce, text, tag.
 content_ciphertext bytea NOT NULL CHECK(octet_length(content_ciphertext)>=29 AND get_byte(content_ciphertext,0)=2),
 UNIQUE(conversation_id,seq)
);
-- A turn says what was written and shown; nothing changes it afterwards. It goes with its conversation.
DROP TRIGGER IF EXISTS help_chat_turn_immutable ON support_chat.turn;
CREATE TRIGGER help_chat_turn_immutable BEFORE UPDATE ON support_chat.turn
 FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- Each deletion an operator ran on request (support:shred): when, who (the operating-system user, as the old store's shred audit
-- records it), whose conversations or which one, and how many. Never a word of a conversation; never changed or deleted.
CREATE TABLE IF NOT EXISTS support_chat.erasure_audit (
 audit_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 at timestamptz NOT NULL DEFAULT clock_timestamp(),
 os_user text NOT NULL CHECK(char_length(os_user) BETWEEN 1 AND 128 AND os_user !~ '[[:cntrl:]]'),
 target_kind text NOT NULL CHECK(target_kind IN('owner','conversation')),
 -- The account's owner reference, or the conversation's id.
 target_ref uuid NOT NULL,
 conversations_deleted integer NOT NULL CHECK(conversations_deleted>=1)
);
DROP TRIGGER IF EXISTS help_chat_erasure_audit_kept ON support_chat.erasure_audit;
CREATE TRIGGER help_chat_erasure_audit_kept BEFORE UPDATE OR DELETE ON support_chat.erasure_audit
 FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

CREATE TABLE IF NOT EXISTS staff.help_chat_reader (
 reader_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 staff_id uuid NOT NULL REFERENCES staff.subject,
 granted_by_staff_id uuid NOT NULL,
 -- The giver's designation as Owner (staff.owner_designation.designation_id): a gift counts only while that very designation is the
 -- active one, so it lapses when the Owner changes, and stays lapsed when the same person becomes Owner again.
 granted_designation_id uuid NOT NULL,
 granted_operation_id uuid NOT NULL UNIQUE,
 granted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 -- Taken back, or set aside by the next gift, by the Owner of the day, whoever gave it.
 revoked_at timestamptz,
 revoked_by_staff_id uuid,
 revoked_operation_id uuid UNIQUE,
 CHECK((revoked_at IS NULL) = (revoked_by_staff_id IS NULL) AND (revoked_at IS NULL) = (revoked_operation_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS help_chat_reader_one_open ON staff.help_chat_reader(staff_id) WHERE revoked_at IS NULL;
-- The rows are the record of every gift and taking back: none is deleted.
DROP TRIGGER IF EXISTS help_chat_reader_kept ON staff.help_chat_reader;
CREATE TRIGGER help_chat_reader_kept BEFORE DELETE OR TRUNCATE ON staff.help_chat_reader
 FOR EACH STATEMENT EXECUTE FUNCTION staff.reject_mutation();

SELECT core.install_truncate_guard('support_chat.conversation');
SELECT core.install_truncate_guard('support_chat.conversation_key');
SELECT core.install_truncate_guard('support_chat.turn');
SELECT core.install_truncate_guard('support_chat.erasure_audit');

-- 1. Saving, on the API's support login ----------------------------------------------------------------------------------------
-- The conversation a token names, for the account that presents it: its id, its wrapped key and how many turns it has. Nothing
-- when the token is unknown, the conversation is 12 months past its last message, or it belongs to another account or to none
-- while an account presents it (or to an account while nobody is signed in): the API then starts a new conversation.
CREATE OR REPLACE FUNCTION support_chat.resolve(p_token_sha256 text,p_owner uuid)
RETURNS TABLE(conversation_id uuid,wrapped_key bytea,turn_count integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT chat.conversation_id,chat_key.wrapped_key,chat.turn_count
 FROM support_chat.conversation AS chat
 JOIN support_chat.conversation_key AS chat_key ON chat_key.conversation_id=chat.conversation_id
 WHERE chat.token_sha256=p_token_sha256 AND chat.owner_ref IS NOT DISTINCT FROM p_owner
  AND chat.last_message_at>=clock_timestamp()-interval '12 months'
$$;

-- One exchange: the person's turn and the helper's, sealed by the API. For an account (p_owner), its row is held first, shared,
-- until the save commits, and it must be active: else nothing is written and the answer is OWNER_GONE. An account's closing marks
-- it suspended in the transaction that prepares it, which waits for a save holding the row; so a save either commits before the
-- closing prepares (and the closing's support step deletes it) or sees the account suspended. With p_wrapped_key the conversation
-- is new: it is written with its key, its token's digest, its account (or none) and its language. Without it the conversation must
-- exist under that token, belong to the same account (or to none), be within its 12 months and have room for two more turns;
-- otherwise nothing is written and the answer is START_NEW, and the API starts a new conversation. 'STORED' once both turns are
-- written and the conversation's last message is now.
CREATE OR REPLACE FUNCTION support_chat.append(p_conversation uuid,p_token_sha256 text,p_owner uuid,p_language text,p_wrapped_key bytea,
 p_outcome text,p_person_turn uuid,p_person_content bytea,p_helper_turn uuid,p_helper_content bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v support_chat.conversation%ROWTYPE;t timestamptz:=clock_timestamp();
BEGIN
 IF p_conversation IS NULL OR p_token_sha256 IS NULL OR p_person_turn IS NULL OR p_helper_turn IS NULL OR p_person_turn=p_helper_turn
  OR p_outcome IS NULL OR p_person_content IS NULL OR p_helper_content IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='HELP_CHAT_INPUT_INVALID';
 END IF;
 IF p_owner IS NOT NULL THEN
  PERFORM 1 FROM identity."user" AS account WHERE account.owner_ref=p_owner AND account.state='active' FOR SHARE OF account;
  IF NOT FOUND THEN RETURN 'OWNER_GONE';END IF;
 END IF;
 IF p_wrapped_key IS NOT NULL THEN
  INSERT INTO support_chat.conversation(conversation_id,token_sha256,owner_ref,language,started_at,last_message_at,turn_count)
   VALUES(p_conversation,p_token_sha256,p_owner,p_language,t,t,0);
  INSERT INTO support_chat.conversation_key(conversation_id,wrapped_key,created_at) VALUES(p_conversation,p_wrapped_key,t);
 END IF;
 SELECT * INTO v FROM support_chat.conversation AS chat
  WHERE chat.conversation_id=p_conversation AND chat.token_sha256=p_token_sha256 FOR UPDATE;
 IF v.conversation_id IS NULL OR v.owner_ref IS DISTINCT FROM p_owner OR v.last_message_at<t-interval '12 months'
  OR v.turn_count+2>400 THEN
  RETURN 'START_NEW';
 END IF;
 INSERT INTO support_chat.turn(turn_id,conversation_id,seq,role,outcome,at,content_ciphertext)
  VALUES(p_person_turn,p_conversation,v.turn_count+1,'person',p_outcome,t,p_person_content),
   (p_helper_turn,p_conversation,v.turn_count+2,'helper',p_outcome,t,p_helper_content);
 UPDATE support_chat.conversation SET turn_count=v.turn_count+2,last_message_at=GREATEST(v.last_message_at,t)
  WHERE conversation_id=p_conversation;
 RETURN 'STORED';
END $$;

-- The daily deletion: at most p_limit conversations whose last message is more than 12 months old, oldest first, each with its key
-- and its turns. The count deleted; the API calls it again while it returns its limit. The period is this function's, not a
-- setting's.
CREATE OR REPLACE FUNCTION support_chat.expire_due(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='HELP_CHAT_INPUT_INVALID';END IF;
 DELETE FROM support_chat.conversation AS chat WHERE chat.conversation_id IN(
  SELECT due.conversation_id FROM support_chat.conversation AS due
  WHERE due.last_message_at<clock_timestamp()-interval '12 months'
  ORDER BY due.last_message_at,due.conversation_id LIMIT p_limit FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;

-- The daily pass's second part: at most p_limit conversations whose account no longer exists (closed by a release that does not
-- know this schema, or by anything else that deleted the account's row), each with its key and its turns. The count deleted.
CREATE OR REPLACE FUNCTION support_chat.erase_orphans(p_limit integer) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>1000 THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='HELP_CHAT_INPUT_INVALID';END IF;
 DELETE FROM support_chat.conversation AS chat WHERE chat.conversation_id IN(
  SELECT orphan.conversation_id FROM support_chat.conversation AS orphan
  WHERE orphan.owner_ref IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM identity."user" AS account WHERE account.owner_ref=orphan.owner_ref)
  ORDER BY orphan.conversation_id LIMIT p_limit FOR UPDATE SKIP LOCKED);
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;

-- An operator's deletion on request, written in support_chat.erasure_audit with the operating-system user that ran it.
-- p_kind 'owner': every conversation of one account, named by its owner reference, or by the reference of one of its signed-in
-- conversations (the first eight characters of the conversation's id, upper case, which the person was shown and quotes).
-- p_kind 'conversation': the one conversation whose id or reference p_target is. A reference that more than one conversation
-- shares deletes nothing and answers AMBIGUOUS with how many share it; the reference of a signed-out conversation names no account
-- and answers NOT_FOUND for 'owner'. The conversations are locked before they are counted, so the count written is what went.
-- {outcome: DELETED, conversations} or {outcome: NOT_FOUND} (nothing written) or {outcome: AMBIGUOUS, matches}.
CREATE OR REPLACE FUNCTION support_chat.erase_by_operator(p_kind text,p_target text,p_os_user text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_ids uuid[];n integer;v_target uuid;v_reference boolean;
BEGIN
 IF p_os_user IS NULL OR char_length(p_os_user) NOT BETWEEN 1 AND 128 OR p_os_user ~ '[[:cntrl:]]' OR p_target IS NULL
  OR (p_target !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' AND p_target !~ '^[0-9A-F]{8}$')
  OR p_kind IS NULL OR p_kind NOT IN('owner','conversation') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='HELP_CHAT_INPUT_INVALID';
 END IF;
 v_reference:=p_target ~ '^[0-9A-F]{8}$';
 -- The conversations the target names: by id, or by reference.
 v_ids:=ARRAY(SELECT chat.conversation_id FROM support_chat.conversation AS chat
  WHERE CASE WHEN v_reference THEN upper(left(chat.conversation_id::text,8))=p_target ELSE chat.conversation_id=p_target::uuid END
  ORDER BY chat.conversation_id FOR UPDATE);
 IF p_kind='owner' AND NOT v_reference THEN
  v_target:=p_target::uuid;
 ELSE
  IF cardinality(v_ids)>1 THEN RETURN jsonb_build_object('outcome','AMBIGUOUS','matches',cardinality(v_ids));END IF;
  IF cardinality(v_ids)=0 THEN RETURN jsonb_build_object('outcome','NOT_FOUND');END IF;
  IF p_kind='owner' THEN
   v_target:=(SELECT chat.owner_ref FROM support_chat.conversation AS chat WHERE chat.conversation_id=v_ids[1]);
   IF v_target IS NULL THEN RETURN jsonb_build_object('outcome','NOT_FOUND');END IF;
  ELSE
   v_target:=v_ids[1];
  END IF;
 END IF;
 IF p_kind='owner' THEN
  v_ids:=ARRAY(SELECT chat.conversation_id FROM support_chat.conversation AS chat WHERE chat.owner_ref=v_target
   ORDER BY chat.conversation_id FOR UPDATE);
  IF cardinality(v_ids)=0 THEN RETURN jsonb_build_object('outcome','NOT_FOUND');END IF;
 END IF;
 DELETE FROM support_chat.conversation AS chat WHERE chat.conversation_id=ANY(v_ids);
 GET DIAGNOSTICS n=ROW_COUNT;
 INSERT INTO support_chat.erasure_audit(os_user,target_kind,target_ref,conversations_deleted) VALUES(p_os_user,p_kind,v_target,n);
 RETURN jsonb_build_object('outcome','DELETED','conversations',n);
END $$;

-- Closing an account: every conversation of that account goes, with its keys and turns. The count deleted.
CREATE OR REPLACE FUNCTION support_chat.erase_owner(p_owner uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 IF p_owner IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='HELP_CHAT_INPUT_INVALID';END IF;
 DELETE FROM support_chat.conversation AS chat WHERE chat.owner_ref=p_owner;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;

-- The closing's readback: how many conversations of the account are still there (it accepts only 0).
CREATE OR REPLACE FUNCTION support_chat.live_owner_count(p_owner uuid) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT count(*)::integer FROM support_chat.conversation AS chat WHERE chat.owner_ref=p_owner
$$;

-- The master key's rotation: every wrapped key, by conversation.
CREATE OR REPLACE FUNCTION support_chat.list_wrapped_keys() RETURNS TABLE(conversation_id uuid,wrapped_key bytea)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT chat_key.conversation_id,chat_key.wrapped_key FROM support_chat.conversation_key AS chat_key ORDER BY chat_key.conversation_id
$$;

-- One re-wrapped key, only while the row still holds the bytes the rotation read (a conversation deleted meanwhile is left gone).
CREATE OR REPLACE FUNCTION support_chat.replace_wrapped_key(p_conversation uuid,p_expected bytea,p_next bytea) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE n integer;
BEGIN
 UPDATE support_chat.conversation_key SET wrapped_key=p_next WHERE conversation_id=p_conversation AND wrapped_key=p_expected;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=1;
END $$;

-- The API's boot check: every conversation has its key and as many turns as it counts, numbered 1 to that count.
CREATE OR REPLACE FUNCTION support_chat.assert_key_coverage() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT NOT EXISTS(SELECT 1 FROM support_chat.conversation AS chat
   LEFT JOIN support_chat.conversation_key AS chat_key ON chat_key.conversation_id=chat.conversation_id
   WHERE chat_key.conversation_id IS NULL
    OR chat.turn_count<>(SELECT count(*) FROM support_chat.turn AS turn WHERE turn.conversation_id=chat.conversation_id)
    OR chat.turn_count<>COALESCE((SELECT max(turn.seq) FROM support_chat.turn AS turn WHERE turn.conversation_id=chat.conversation_id),0))
$$;

-- 2. Reading, for the staff owner's doors and the export ------------------------------------------------------------------------
-- The list the Team page shows, newest last message first: no text, no key. Before p_before (null: from now), at most p_limit
-- (1 to 100), and only those whose reference (the first eight characters of the id, upper case) starts with p_reference when it is
-- given. {conversations: [{id, reference, started_at, last_message_at, language, signed_in, turns}], next_before}.
CREATE OR REPLACE FUNCTION support_chat.list_internal(p_before timestamptz,p_limit integer,p_reference text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_rows jsonb;v_count integer;v_last timestamptz;
BEGIN
 IF p_limit IS NULL OR p_limit<1 OR p_limit>100 OR (p_reference IS NOT NULL AND p_reference !~ '^[0-9A-F]{1,8}$') THEN
  RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='HELP_CHAT_INPUT_INVALID';
 END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('id',shown.conversation_id,'reference',upper(left(shown.conversation_id::text,8)),
   'started_at',shown.started_at,'last_message_at',shown.last_message_at,'language',shown.language,
   'signed_in',shown.owner_ref IS NOT NULL,'turns',shown.turn_count) ORDER BY shown.last_message_at DESC,shown.conversation_id),'[]'::jsonb),
  count(*)::integer,min(shown.last_message_at) INTO v_rows,v_count,v_last
 FROM (SELECT chat.* FROM support_chat.conversation AS chat
   WHERE chat.last_message_at>=clock_timestamp()-interval '12 months'
    AND (p_before IS NULL OR chat.last_message_at<p_before)
    AND (p_reference IS NULL OR upper(left(chat.conversation_id::text,8)) LIKE p_reference||'%')
   ORDER BY chat.last_message_at DESC,chat.conversation_id LIMIT p_limit) AS shown;
 RETURN jsonb_build_object('conversations',v_rows,'next_before',CASE WHEN v_count=p_limit THEN to_jsonb(v_last) END);
END $$;

-- Holds one conversation against the daily deletion and an account's closing until the transaction ends. Whether it is there and
-- within its 12 months.
CREATE OR REPLACE FUNCTION support_chat.hold_internal(p_conversation uuid) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 RETURN EXISTS(SELECT 1 FROM support_chat.conversation AS chat WHERE chat.conversation_id=p_conversation
  AND chat.last_message_at>=clock_timestamp()-interval '12 months' FOR SHARE);
END $$;

-- One conversation, sealed: {id, reference, language, signed_in, started_at, last_message_at, wrapped_key (hex), turns: [{turn_id,
-- seq, role, outcome, at, content (hex)}]}, its turns in order; null when it is not there.
CREATE OR REPLACE FUNCTION support_chat.sealed_internal(p_conversation uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',chat.conversation_id,'reference',upper(left(chat.conversation_id::text,8)),'language',chat.language,
   'signed_in',chat.owner_ref IS NOT NULL,'started_at',chat.started_at,'last_message_at',chat.last_message_at,
   'wrapped_key',encode(chat_key.wrapped_key,'hex'),
   'turns',COALESCE((SELECT jsonb_agg(jsonb_build_object('turn_id',turn.turn_id,'seq',turn.seq,'role',turn.role,'outcome',turn.outcome,
     'at',turn.at,'content',encode(turn.content_ciphertext,'hex')) ORDER BY turn.seq)
    FROM support_chat.turn AS turn WHERE turn.conversation_id=chat.conversation_id),'[]'::jsonb))
 FROM support_chat.conversation AS chat
 JOIN support_chat.conversation_key AS chat_key ON chat_key.conversation_id=chat.conversation_id
 WHERE chat.conversation_id=p_conversation AND chat.last_message_at>=clock_timestamp()-interval '12 months'
$$;

-- An account's conversations for its data export, oldest first, each sealed as above without the signed-in mark (all are).
CREATE OR REPLACE FUNCTION support_chat.export_internal(p_owner uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT COALESCE(jsonb_agg(support_chat.sealed_internal(chat.conversation_id)-'signed_in' ORDER BY chat.started_at,chat.conversation_id),'[]'::jsonb)
 FROM support_chat.conversation AS chat
 WHERE p_owner IS NOT NULL AND chat.owner_ref=p_owner AND chat.last_message_at>=clock_timestamp()-interval '12 months'
$$;

-- 3. Who may read help chats ----------------------------------------------------------------------------------------------------
-- 'OWNER', 'READER' or null for a staff context and its session token. The Owner: TEAM_GRANT and the active owner designation (0142's
-- staff.authorize_action). A reader: an active member, not held, with a gift of "may read help chats" not taken back and given during
-- the owner designation that is active now; after any change of Owner, the Owner of the day gives it again.
CREATE OR REPLACE FUNCTION staff.help_chat_access_internal(p_context jsonb,p_token text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF staff.read_current_context(p_context,p_token) IS NULL THEN RETURN NULL;END IF;
 IF staff.authorize_action(p_context,'TEAM_GRANT') IS TRUE THEN RETURN 'OWNER';END IF;
 IF EXISTS(SELECT 1 FROM staff.help_chat_reader AS reader
   JOIN staff.subject AS member ON member.staff_id=reader.staff_id
   JOIN staff.owner_designation AS designation ON designation.designation_id=reader.granted_designation_id AND designation.active
   WHERE reader.staff_id=(p_context->>'staffId')::uuid AND reader.revoked_at IS NULL AND member.state='ACTIVE'
    AND member.user_id=(p_context->>'userId')::uuid AND identity.read_account_security_hold(member.user_id) IS DISTINCT FROM true) THEN
  RETURN 'READER';
 END IF;
 RETURN NULL;
END $$;

-- The list, for the Owner or a reader: no text, no audit row. Asked before anything is read and again at the end.
CREATE OR REPLACE FUNCTION staff.read_help_chats(p_context jsonb,p_token text,p_before timestamptz,p_limit integer,p_reference text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_access text;v_result jsonb;
BEGIN
 v_access:=staff.help_chat_access_internal(p_context,p_token);
 IF v_access IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 v_result:=support_chat.list_internal(p_before,p_limit,p_reference);
 IF staff.help_chat_access_internal(p_context,p_token) IS DISTINCT FROM v_access THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN v_result;
END $$;

-- One opening. The Owner or a reader before anything, the alert intent required (the team tools must be open), the conversation held
-- against its deletion, then the audit row with its alert, and only then the sealed turns and the wrapped key; the reader asked again
-- at the end. {outcome: OPEN, openedAt, ...the sealed conversation} or {outcome: NOT_FOUND} with nothing written.
CREATE OR REPLACE FUNCTION staff.open_help_chat(p_context jsonb,p_token text,p_conversation uuid,p_operation uuid,p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid:=(p_context->>'staffId')::uuid;v_user uuid:=(p_context->>'userId')::uuid;v_sealed jsonb;v_recorded jsonb;
BEGIN
 IF staff.help_chat_access_internal(p_context,p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='STAFF_ALERT_UNAVAILABLE';END IF;
 IF p_conversation IS NULL OR p_operation IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023',MESSAGE='HELP_CHAT_INPUT_INVALID';END IF;
 IF support_chat.hold_internal(p_conversation) THEN
  v_recorded:=staff.record_mutation(p_operation,'GRANT',v_staff,v_staff,
   jsonb_build_object('code','SECURITY_RESPONSE','ticketRef','help-chat-read:'||p_conversation::text),v_user,p_alert,
   jsonb_build_array(v_staff,p_conversation,p_operation));
  IF NOT EXISTS(SELECT 1 FROM staff.audit_event AS audit WHERE audit.operation_id=p_operation
    AND audit.ticket_ref='help-chat-read:'||p_conversation::text AND audit.actor_staff_id=v_staff) THEN
   RAISE EXCEPTION 'HELP_CHAT_NOT_AUDITED';
  END IF;
  v_sealed:=support_chat.sealed_internal(p_conversation);
  IF v_sealed IS NULL THEN RAISE EXCEPTION 'HELP_CHAT_NOT_AUDITED';END IF;
 END IF;
 IF staff.help_chat_access_internal(p_context,p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN CASE WHEN v_sealed IS NULL THEN jsonb_build_object('outcome','NOT_FOUND')
  ELSE jsonb_build_object('outcome','OPEN','openedAt',v_recorded->'recordedAt')||v_sealed END;
END $$;

-- After the API opened the turns: {outcome: OPEN} while the staff member who made the opening may still read, the opening is theirs
-- and at most two minutes old (else EXPIRED), and the conversation is still there (else GONE: deleted meanwhile, by its 12 months
-- or by its account's closing). An operation that is no opening of this conversation by this staff member is refused.
CREATE OR REPLACE FUNCTION staff.confirm_help_chat(p_context jsonb,p_token text,p_conversation uuid,p_operation uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_recorded timestamptz;v_outcome text;
BEGIN
 IF staff.help_chat_access_internal(p_context,p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 SELECT audit.recorded_at INTO v_recorded FROM staff.audit_event AS audit WHERE audit.operation_id=p_operation
  AND audit.ticket_ref='help-chat-read:'||p_conversation::text AND audit.actor_staff_id=(p_context->>'staffId')::uuid;
 IF v_recorded IS NULL THEN RAISE EXCEPTION 'HELP_CHAT_NOT_AUDITED';END IF;
 v_outcome:=CASE WHEN v_recorded<=clock_timestamp()-interval '2 minutes' THEN 'EXPIRED'
  WHEN support_chat.hold_internal(p_conversation) THEN 'OPEN' ELSE 'GONE' END;
 IF staff.help_chat_access_internal(p_context,p_token) IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 RETURN jsonb_build_object('outcome',v_outcome);
END $$;

-- 4. The Owner gives and takes back "may read help chats" -----------------------------------------------------------------------
-- The Owner's list: every active member but the Owner, by when they joined, each with since when they may read help chats under the
-- Owner's current designation (a gift of an earlier one does not count). The page names a member by the pseudonym 0146's page uses.
CREATE OR REPLACE FUNCTION staff.read_help_chat_readers(p_context jsonb,p_token text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_staff uuid:=(p_context->>'staffId')::uuid;v_designation uuid;v_result jsonb;
BEGIN
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 SELECT designation.designation_id INTO v_designation FROM staff.owner_designation AS designation WHERE designation.staff_id=v_staff AND designation.active;
 IF v_designation IS NULL THEN RAISE EXCEPTION 'STAFF_AUTHORITY_INVALID';END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('staff_id',shown.staff_id,'pseudonym','staff-'||replace(shown.staff_id::text,'-',''),
   'since',reader.granted_at) ORDER BY shown.created_at,shown.staff_id),'[]'::jsonb) INTO v_result
 FROM (SELECT member.staff_id,member.created_at FROM staff.subject AS member
   WHERE member.state='ACTIVE' AND member.staff_id<>v_staff
    AND NOT EXISTS(SELECT 1 FROM staff.owner_designation AS designation WHERE designation.staff_id=member.staff_id AND designation.active)
   ORDER BY member.created_at,member.staff_id LIMIT 100) AS shown
 LEFT JOIN staff.help_chat_reader AS reader ON reader.staff_id=shown.staff_id AND reader.revoked_at IS NULL AND reader.granted_designation_id=v_designation;
 PERFORM staff.require_http_authority(p_context,p_token,'TEAM_GRANT');
 RETURN jsonb_build_object('members',v_result);
END $$;

-- The body a proof for a change binds, the same canonical JSON the API digests: the action TEAM_GRANT, which change, the member and
-- the operation.
CREATE OR REPLACE FUNCTION staff.help_chat_reader_body(p_command jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
BEGIN
 RETURN register.canonical_json_text(json_build_object('action','TEAM_GRANT','intent',p_command->>'intent','target_id',p_command->>'targetId',
  'expected_revision',0,'operation_id',p_command->>'operationId')::text);
END $$;

-- The one door. p_command is {intent: HELP_CHAT_READER_GIVE | HELP_CHAT_READER_TAKE_BACK, targetId (the member's staff id),
-- operationId}; p_alert is the independent alert, required (the team tools must be open). The audit row: the existing event GRANT, the
-- reason GRANT_CHANGE and a reference saying which change, the member as its subject.
CREATE OR REPLACE FUNCTION staff.change_help_chat_reader(p_context jsonb,p_proof uuid,p_binding jsonb,p_command jsonb,p_alert jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 v_staff uuid:=(p_context->>'staffId')::uuid;v_user uuid:=(p_context->>'userId')::uuid;
 v_intent text;v_target uuid;v_operation uuid;v_member staff.subject%ROWTYPE;v_designation uuid;v_given boolean;v_open boolean;t timestamptz;
BEGIN
 IF core.jsonb_has_exact_keys(p_command,ARRAY['intent','targetId','operationId']) IS DISTINCT FROM true
  OR jsonb_typeof(p_command->'intent') IS DISTINCT FROM 'string' OR (p_command->>'intent') NOT IN('HELP_CHAT_READER_GIVE','HELP_CHAT_READER_TAKE_BACK')
  OR jsonb_typeof(p_command->'targetId') IS DISTINCT FROM 'string' OR (p_command->>'targetId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  OR jsonb_typeof(p_command->'operationId') IS DISTINCT FROM 'string' OR (p_command->>'operationId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  RAISE EXCEPTION 'HELP_CHAT_READER_COMMAND_INVALID';
 END IF;
 v_intent:=p_command->>'intent';v_target:=(p_command->>'targetId')::uuid;v_operation:=(p_command->>'operationId')::uuid;
 -- Both accounts' security state held still, then one change of the list at a time.
 PERFORM identity.lock_security_subjects(ARRAY[v_user]||COALESCE((SELECT ARRAY[member.user_id] FROM staff.subject AS member
  WHERE member.staff_id=v_target AND member.user_id IS NOT NULL),ARRAY[]::uuid[]));
 PERFORM pg_advisory_xact_lock(hashtextextended('staff:help-chat-readers',0));
 SELECT designation.designation_id INTO v_designation FROM staff.owner_designation AS designation WHERE designation.staff_id=v_staff AND designation.active;
 IF staff.authorize_action(p_context,'TEAM_GRANT') IS DISTINCT FROM true OR v_designation IS NULL THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='STAFF_AUTHORITY_INVALID';
 END IF;
 IF p_alert IS NULL THEN RAISE EXCEPTION USING ERRCODE='P0001',MESSAGE='STAFF_ALERT_UNAVAILABLE';END IF;
 IF p_binding->>'action' IS DISTINCT FROM 'TEAM_GRANT' OR p_binding->>'targetId' IS DISTINCT FROM v_target::text
  OR p_binding->>'operationId' IS DISTINCT FROM v_operation::text OR p_binding->'expectedRevision' IS DISTINCT FROM '0'::jsonb
  OR p_binding->>'bodySha256' IS DISTINCT FROM encode(sha256(convert_to(staff.help_chat_reader_body(p_command),'UTF8')),'hex') THEN
  RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='STAFF_PROOF_INVALID';
 END IF;
 SELECT * INTO v_member FROM staff.subject WHERE staff_id=v_target FOR UPDATE;
 -- A gift counts only under the designation it was given in; any open row, whoever gave it, is the Owner of the day's to take back.
 v_given:=EXISTS(SELECT 1 FROM staff.help_chat_reader AS reader WHERE reader.staff_id=v_target AND reader.revoked_at IS NULL
  AND reader.granted_designation_id=v_designation);
 v_open:=EXISTS(SELECT 1 FROM staff.help_chat_reader AS reader WHERE reader.staff_id=v_target AND reader.revoked_at IS NULL);
 IF v_intent='HELP_CHAT_READER_GIVE' THEN
  IF v_member.staff_id IS NULL OR v_member.state<>'ACTIVE' OR v_member.staff_id=v_staff
   OR identity.read_account_security_hold(v_member.user_id) IS DISTINCT FROM false
   OR EXISTS(SELECT 1 FROM staff.owner_designation WHERE staff_id=v_target AND active) THEN
   RAISE EXCEPTION 'STAFF_TARGET_INVALID';
  END IF;
  IF v_given THEN RAISE EXCEPTION 'HELP_CHAT_READER_ALREADY';END IF;
 ELSIF NOT v_open THEN RAISE EXCEPTION 'HELP_CHAT_READER_NOT_GIVEN';
 END IF;
 -- Used once: a second press, or the same proof again, needs a new touch of the key.
 PERFORM staff.consume_action(p_context,p_proof,p_binding,'TEAM_GRANT','TEAM_GRANT',v_target,v_operation);
 t:=clock_timestamp();
 -- Any open gift, an earlier designation's included, is set aside by this change, whichever it is; a new gift is this designation's.
 UPDATE staff.help_chat_reader SET revoked_at=t,revoked_by_staff_id=v_staff,revoked_operation_id=v_operation WHERE staff_id=v_target AND revoked_at IS NULL;
 IF v_intent='HELP_CHAT_READER_GIVE' THEN
  INSERT INTO staff.help_chat_reader(staff_id,granted_by_staff_id,granted_designation_id,granted_operation_id,granted_at) VALUES(v_target,v_staff,v_designation,v_operation,t);
 END IF;
 RETURN staff.record_mutation(v_operation,'GRANT',v_staff,v_target,
  jsonb_build_object('code','GRANT_CHANGE','ticketRef',CASE v_intent WHEN 'HELP_CHAT_READER_GIVE' THEN 'help-chat-reader:give' ELSE 'help-chat-reader:take-back' END),
  v_user,p_alert,jsonb_build_array(v_staff,p_binding,p_command));
END $$;

-- 5. The person's data export -----------------------------------------------------------------------------------------------------
-- The account's saved conversations, sealed, for the export of an account whose export the calling worker holds the live lease of
-- (0128's lease gate), else DATA_EXPORT_LEASE_INVALID. A signed-out conversation belongs to no account and is never among them.
CREATE OR REPLACE FUNCTION identity.read_data_export_help_chats(p_export_id uuid,p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE v_user uuid;v_owner_ref uuid;
BEGIN
 v_user:=identity.data_export_lease_user(p_export_id,p_worker);
 SELECT account.owner_ref INTO v_owner_ref FROM identity."user" AS account WHERE account.user_id=v_user;
 RETURN support_chat.export_internal(v_owner_ref);
END $$;

-- 6. Owners and the exact grants -----------------------------------------------------------------------------------------------------
-- The schema, its tables and its functions take the owner of support.session, as the help chat's other tables have; the staff table,
-- the doors and the body are the staff owner's, as 0235's are; the export reader is 0115's export owner's (the owner of
-- identity.data_export), as 0241's waits reader is. The step refuses to apply where an owner could not call or read what it must.
-- n1: reviewed gives only the new schema, tables and functions their owners and checks what those owners may call and read; touches no earlier object
DO $help_chat_owner$
DECLARE v_owner name;v_export_owner name;v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid='support.session'::regclass;
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_export_owner FROM pg_catalog.pg_class AS c WHERE c.oid='identity.data_export'::regclass;
  EXECUTE pg_catalog.format('ALTER SCHEMA support_chat OWNER TO %I',v_owner);
  FOREACH v_name IN ARRAY ARRAY['support_chat.conversation','support_chat.conversation_key','support_chat.turn','support_chat.erasure_audit'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['support_chat.resolve(text,uuid)',
    'support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea)','support_chat.expire_due(integer)',
    'support_chat.erase_orphans(integer)','support_chat.erase_by_operator(text,text,text)',
    'support_chat.erase_owner(uuid)','support_chat.live_owner_count(uuid)','support_chat.list_wrapped_keys()',
    'support_chat.replace_wrapped_key(uuid,bytea,bytea)','support_chat.assert_key_coverage()',
    'support_chat.list_internal(timestamp with time zone,integer,text)','support_chat.hold_internal(uuid)',
    'support_chat.sealed_internal(uuid)','support_chat.export_internal(uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I',v_name,v_owner);
  END LOOP;
  -- The save holds the account's row (shared) and the daily pass reads whether the account still exists, both as this owner.
  IF NOT pg_catalog.has_table_privilege(v_owner,'identity."user"','SELECT')
    OR NOT pg_catalog.has_table_privilege(v_owner,'identity."user"','UPDATE') THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='HELP_CHAT_OWNER_UNABLE identity."user"';
  END IF;
  EXECUTE pg_catalog.format('ALTER FUNCTION identity.read_data_export_help_chats(uuid,uuid) OWNER TO %I',v_export_owner);
  IF NOT pg_catalog.has_function_privilege(v_export_owner,'identity.data_export_lease_user(uuid,uuid)','EXECUTE')
    OR NOT pg_catalog.has_table_privilege(v_export_owner,'identity."user"','SELECT') THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='HELP_CHAT_OWNER_UNABLE export';
  END IF;
  -- The turns' trigger and the reader table's trigger call these as the tables' owners.
  IF NOT pg_catalog.has_function_privilege(v_owner,'core.reject_mutation()','EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='42501',MESSAGE='HELP_CHAT_OWNER_UNABLE core.reject_mutation()';
  END IF;
END
$help_chat_owner$;
ALTER TABLE staff.help_chat_reader OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.help_chat_access_internal(jsonb,text) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_help_chats(jsonb,text,timestamp with time zone,integer,text) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.open_help_chat(jsonb,text,uuid,uuid,jsonb) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.confirm_help_chat(jsonb,text,uuid,uuid) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.read_help_chat_readers(jsonb,text) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.help_chat_reader_body(jsonb) OWNER TO debateai_staff_security_owner;
ALTER FUNCTION staff.change_help_chat_reader(jsonb,uuid,jsonb,jsonb,jsonb) OWNER TO debateai_staff_security_owner;
REVOKE ALL ON SCHEMA support_chat FROM PUBLIC;
REVOKE ALL ON support_chat.conversation,support_chat.conversation_key,support_chat.turn,support_chat.erasure_audit,staff.help_chat_reader
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_support;
REVOKE ALL ON support_chat.conversation,support_chat.conversation_key,support_chat.turn,support_chat.erasure_audit FROM debateai_staff_security_owner;
REVOKE ALL ON FUNCTION support_chat.resolve(text,uuid),support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea),
  support_chat.expire_due(integer),support_chat.erase_orphans(integer),support_chat.erase_by_operator(text,text,text),
  support_chat.erase_owner(uuid),support_chat.live_owner_count(uuid),support_chat.list_wrapped_keys(),
  support_chat.replace_wrapped_key(uuid,bytea,bytea),support_chat.assert_key_coverage(),
  support_chat.list_internal(timestamp with time zone,integer,text),support_chat.hold_internal(uuid),support_chat.sealed_internal(uuid),
  support_chat.export_internal(uuid),
  staff.help_chat_access_internal(jsonb,text),staff.read_help_chats(jsonb,text,timestamp with time zone,integer,text),
  staff.open_help_chat(jsonb,text,uuid,uuid,jsonb),staff.confirm_help_chat(jsonb,text,uuid,uuid),staff.read_help_chat_readers(jsonb,text),
  staff.help_chat_reader_body(jsonb),staff.change_help_chat_reader(jsonb,uuid,jsonb,jsonb,jsonb),identity.read_data_export_help_chats(uuid,uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_support;
REVOKE ALL ON FUNCTION support_chat.resolve(text,uuid),support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea),
  support_chat.expire_due(integer),support_chat.erase_orphans(integer),support_chat.erase_by_operator(text,text,text),
  support_chat.erase_owner(uuid),support_chat.live_owner_count(uuid),support_chat.list_wrapped_keys(),
  support_chat.replace_wrapped_key(uuid,bytea,bytea),support_chat.assert_key_coverage(),support_chat.export_internal(uuid),
  identity.read_data_export_help_chats(uuid,uuid)
  FROM debateai_staff_security_owner;
-- Saving, the daily deletion, the closing of an account, the operator's deletion on request (support:shred, on the same
-- credential), the master key's rotation and the boot check: the API's support login.
GRANT USAGE ON SCHEMA support_chat TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.resolve(text,uuid) TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea) TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.expire_due(integer) TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.erase_orphans(integer) TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.erase_by_operator(text,text,text) TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.erase_owner(uuid) TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.live_owner_count(uuid) TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.list_wrapped_keys() TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.replace_wrapped_key(uuid,bytea,bytea) TO debateai_support;
GRANT EXECUTE ON FUNCTION support_chat.assert_key_coverage() TO debateai_support;
-- The staff owner reads through three functions from its doors.
GRANT USAGE ON SCHEMA support_chat TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION support_chat.list_internal(timestamp with time zone,integer,text) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION support_chat.hold_internal(uuid) TO debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION support_chat.sealed_internal(uuid) TO debateai_staff_security_owner;
-- The team's doors: the API's billing role, as 0235's.
GRANT EXECUTE ON FUNCTION staff.read_help_chats(jsonb,text,timestamp with time zone,integer,text) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.open_help_chat(jsonb,text,uuid,uuid,jsonb) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.confirm_help_chat(jsonb,text,uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.read_help_chat_readers(jsonb,text) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION staff.change_help_chat_reader(jsonb,uuid,jsonb,jsonb,jsonb) TO debateai_billing_runtime;
-- The person's export, behind 0128's lease gate; its owner reads through the export function.
GRANT EXECUTE ON FUNCTION identity.read_data_export_help_chats(uuid,uuid) TO debateai_data_export_worker;
-- n1: reviewed gives the export owner the new schema's USAGE and its one export function; touches no earlier object
DO $help_chat_export_owner$
DECLARE v_export_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_export_owner FROM pg_catalog.pg_class AS c WHERE c.oid='identity.data_export'::regclass;
  EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA support_chat TO %I',v_export_owner);
  EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION support_chat.export_internal(uuid) TO %I',v_export_owner);
END
$help_chat_export_owner$;

-- 7. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ------------------------------------------------------------------------
DO $help_chat_contract$
DECLARE
  v_name text;
  v_role text;
  v_owner name;
  v_writers text[]:=ARRAY['support_chat.resolve(text,uuid)','support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea)',
    'support_chat.expire_due(integer)','support_chat.erase_orphans(integer)','support_chat.erase_by_operator(text,text,text)',
    'support_chat.erase_owner(uuid)','support_chat.live_owner_count(uuid)',
    'support_chat.list_wrapped_keys()','support_chat.replace_wrapped_key(uuid,bytea,bytea)','support_chat.assert_key_coverage()'];
  v_internals text[]:=ARRAY['support_chat.list_internal(timestamp with time zone,integer,text)','support_chat.hold_internal(uuid)',
    'support_chat.sealed_internal(uuid)'];
  v_doors text[]:=ARRAY['staff.read_help_chats(jsonb,text,timestamp with time zone,integer,text)','staff.open_help_chat(jsonb,text,uuid,uuid,jsonb)',
    'staff.confirm_help_chat(jsonb,text,uuid,uuid)','staff.read_help_chat_readers(jsonb,text)','staff.change_help_chat_reader(jsonb,uuid,jsonb,jsonb,jsonb)'];
  v_definers text[];
BEGIN
  v_definers:=v_writers||v_internals||v_doors||ARRAY['support_chat.export_internal(uuid)','staff.help_chat_access_internal(jsonb,text)',
    'identity.read_data_export_help_chats(uuid,uuid)'];
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid='support.session'::regclass;
  -- The schema: the support tables' owner's, and PUBLIC holds nothing on it.
  IF pg_catalog.pg_get_userbyid((SELECT n.nspowner FROM pg_catalog.pg_namespace AS n WHERE n.nspname='support_chat'))<>v_owner
    OR EXISTS(SELECT 1 FROM pg_catalog.pg_namespace AS n,LATERAL pg_catalog.aclexplode(COALESCE(n.nspacl,pg_catalog.acldefault('n',n.nspowner))) AS a
      WHERE n.nspname='support_chat' AND a.grantee=0) THEN
    RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT schema';
  END IF;
  -- Its tables: the same owner, each guarded against TRUNCATE, and no privilege for any login role, PUBLIC or the staff owner.
  FOR v_name IN SELECT pg_catalog.format('%I.%I',n.nspname,c.relname) FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
      WHERE n.nspname='support_chat' AND c.relkind IN('r','p','v','m','S','f') LOOP
    IF pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid=pg_catalog.to_regclass(v_name)))<>v_owner THEN
      RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT owner %', v_name;
    END IF;
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_class AS c,LATERAL pg_catalog.aclexplode(COALESCE(c.relacl,pg_catalog.acldefault('r',c.relowner))) AS a
        WHERE c.oid=pg_catalog.to_regclass(v_name) AND a.grantee=0) THEN
      RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT public table %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_support','debateai_staff_security_owner','debateai_runtime','debateai_billing_runtime',
      'debateai_authorization_runtime','debateai_erasure_runtime','debateai_replay','debateai_data_export_worker','debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_table_privilege(v_role,v_name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT table privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['support_chat.conversation','support_chat.conversation_key','support_chat.turn','support_chat.erasure_audit',
    'staff.help_chat_reader'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid=pg_catalog.to_regclass(v_name)
        AND t.tgname=CASE WHEN v_name='staff.help_chat_reader' THEN 'help_chat_reader_kept' ELSE 'reject_truncate' END AND NOT t.tgisinternal) THEN
      RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT truncate %', v_name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid='support_chat.turn'::regclass AND t.tgname='help_chat_turn_immutable' AND NOT t.tgisinternal)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid='support_chat.erasure_audit'::regclass AND t.tgname='help_chat_erasure_audit_kept' AND NOT t.tgisinternal) THEN
    RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT immutable';
  END IF;
  IF pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid='staff.help_chat_reader'::regclass))<>'debateai_staff_security_owner' THEN
    RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT reader table';
  END IF;
  -- Every function of the schema is one of the fourteen above, a definer on the schema owner with search_path pg_catalog; so are the
  -- doors and the export reader on their owners.
  IF (SELECT count(*) FROM pg_catalog.pg_proc AS p JOIN pg_catalog.pg_namespace AS n ON n.oid=p.pronamespace WHERE n.nspname='support_chat')<>14 THEN
    RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT function count';
  END IF;
  FOREACH v_name IN ARRAY v_definers LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid=pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig='{search_path=pg_catalog}'::text[]
        AND pg_catalog.pg_get_userbyid(p.proowner)=CASE
          WHEN v_name LIKE 'support_chat.%' THEN v_owner
          WHEN v_name LIKE 'staff.%' THEN 'debateai_staff_security_owner'
          ELSE pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid='identity.data_export'::regclass)) END) THEN
      RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT definer %', v_name;
    END IF;
    IF EXISTS(SELECT 1 FROM pg_catalog.pg_proc AS p,LATERAL pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) AS a
        WHERE p.oid=pg_catalog.to_regprocedure(v_name) AND a.grantee=0) THEN
      RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT public function %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_support','debateai_runtime','debateai_billing_runtime','debateai_authorization_runtime',
      'debateai_erasure_runtime','debateai_replay','debateai_data_export_worker','debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role,v_name,'EXECUTE') <> (
          (v_role='debateai_support' AND v_name=ANY(v_writers))
          OR (v_role='debateai_billing_runtime' AND v_name=ANY(v_doors))
          OR (v_role='debateai_data_export_worker' AND v_name='identity.read_data_export_help_chats(uuid,uuid)')) THEN
        RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid=pg_catalog.to_regprocedure('staff.help_chat_reader_body(jsonb)')
      AND NOT p.prosecdef AND p.provolatile='i' AND pg_catalog.pg_get_userbyid(p.proowner)='debateai_staff_security_owner') THEN
    RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT body';
  END IF;
  -- The staff owner reaches the conversations only through the three readers, never a writer or the export.
  FOREACH v_name IN ARRAY v_writers||ARRAY['support_chat.export_internal(uuid)'] LOOP
    IF pg_catalog.has_function_privilege('debateai_staff_security_owner',v_name,'EXECUTE') THEN
      RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT staff owner writer %', v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY v_internals||ARRAY['staff.require_http_authority(jsonb,text,text)','staff.read_current_context(jsonb,text)',
    'staff.authorize_action(jsonb,text)','staff.record_mutation(uuid,text,uuid,uuid,jsonb,uuid,jsonb,jsonb)',
    'staff.consume_action(jsonb,uuid,jsonb,text,text,uuid,uuid)','identity.read_account_security_hold(uuid)',
    'identity.lock_security_subjects(uuid[])','register.canonical_json_text(text)'] LOOP
    IF NOT pg_catalog.has_function_privilege('debateai_staff_security_owner',v_name,'EXECUTE') THEN
      RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT staff owner %', v_name;
    END IF;
  END LOOP;
  IF NOT pg_catalog.has_table_privilege('debateai_staff_security_owner','staff.audit_event','SELECT')
    OR NOT pg_catalog.has_schema_privilege('debateai_staff_security_owner','support_chat','USAGE')
    OR NOT pg_catalog.has_schema_privilege('debateai_support','support_chat','USAGE') THEN
    RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT usage';
  END IF;
  -- The export owner reaches the conversations only through the export function.
  IF NOT pg_catalog.has_function_privilege(pg_catalog.pg_get_userbyid((SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid='identity.data_export'::regclass)),
      'support_chat.export_internal(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT export owner';
  END IF;
  -- The schema support is not touched: the support login still holds no privilege outside it but this schema's USAGE and functions.
  IF EXISTS(SELECT 1 FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid=c.relnamespace
      WHERE n.nspname='support_chat' AND pg_catalog.has_table_privilege('debateai_support',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) THEN
    RAISE EXCEPTION 'HELP_CHAT_0252_CONTRACT support table';
  END IF;
END
$help_chat_contract$;
