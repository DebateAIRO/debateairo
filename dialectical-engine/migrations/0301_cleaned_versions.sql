-- 0301 · A cleaned version of a debate, kept until its owner answers (migrations/lineage/README.md "A cleaned version is kept (0301)").
--
-- Plain words. A person asks to make a debate public and the check finds a private person's details in it. The site prepares a version
-- without them and asks: publish this one, change the words yourself, or keep the debate private. This step is where that version
-- waits. Until the person says yes it is as private as the debate itself: it is sealed under the debate's own key, only its owner's own
-- signed-in request and the site's own work can fetch it, and it goes with the debate and with the account.
--
-- What is kept (schema cleaned_version):
--   proposal      one round per version of the debate and set of refused parts: which version of the debate it was made from, how far it is,
--                 what its AI calls came to, and the sealed version itself. At most one per debate is current; the others are OUT_OF_DATE
--                 and hold no text any more.
--   part_answer   the AIs' answers received while a version is prepared, sealed, so a restart never buys one twice; gone once it is ready.
--   answer        what the person answered: take it, their own words (sealed), or keep the debate private.
--   public_mark   for a debate published this way, which places were changed and by whom (the AI or the author), sealed under the public
--                 page's own key, so it is unreadable once the page is taken down.
-- In the clear are ids, codes, digests, counts and times only: never a word of the debate, a detail that was found, or a name.
--
-- THE VERSION OF THE DEBATE. A proposal is good only for the exact version it was made from, held by two locks:
--   copy_digest    SHA-256 of the public copy the check refused, as the API computes it (apps/api publications.ts publicCopyDigestOf).
--   debate_stand   cleaned_version.stand_of(run): a digest, computed here, of the rows that change when a dig lands on the debate, its
--                  answer, story, paths or main answer are written anew, or a review changes its public page. The caller reads it BEFORE it builds the copy, and the
--                  database compares it again when the version is stored, when the person answers and when the debate is published. So a
--                  proposal the debate has moved past is refused even if nobody noticed the change.
-- A proposal found out of date is marked OUT_OF_DATE in the same call and loses its text and the person's own words.
--
-- How far a proposal is (state):
--   PREPARING        the AIs are asked; their answers are kept in part_answer.
--   OFFERED          ready for the person. outcome READY: it can be taken as it is; INCOMPLETE: some places need the person's own words.
--   WORDS_CHECKING   the person sent their own words; they wait for their check.
--   ACCEPTED         the person's yes, bound to the digest of the exact copy that may be published.
--   KEPT_PRIVATE     the person keeps the debate private. Asking again offers the same version, with no new AI call.
--   NOT_POSSIBLE     no version could be made (outcome NOTHING_TO_CHANGE, CANNOT or FOR_THE_TEAM). It never means "publish".
--   PUBLISHED        the debate is public in this version.
--   OUT_OF_DATE      the debate changed, or the refusal was another one.
--
-- The site's own work, on the API's system login outside any request (debateai_rls_all_accounts):
--   read_stand, begin, read_due, take_try, hold_try, end_try, record_part_answer, note_unanswered, finish, read_current, record_words_result,
--   mark_out_of_date, may_publish, mark_published, settle, read_list_marks, read_debate_marks.
-- The owner, on the API's request login inside their own request (debateai_billing_runtime): read_own, read_own_list, answer_own.
-- A public page, for anybody (debateai_runtime): read_public_mark. The account's export (debateai_data_export_worker): read_data_export.
-- The erasure (debateai_erasure_runtime): erasure_cleaned_version.forget_erased_debate, in a schema of its own, because every release
-- counts at its start the functions that login may run in the schemas it knows, and the release before must still start beside this step.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new schemas, four new tables and new functions, which the release before never reads, writes or
--                   calls; no earlier table, function, trigger or grant changes. That release's erasure does not know these tables: a
--                   debate it erases leaves rows nobody can open (their key is gone and every reader refuses an erased debate), and
--                   cleaned_version.settle removes them.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the tables.
--
-- Replay-safe in the repository's form: CREATE SCHEMA / TABLE / INDEX IF NOT EXISTS, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own
-- tables, CREATE OR REPLACE FUNCTION of names no earlier migration defines, and core.install_truncate_guard (idempotent, 0056).

CREATE SCHEMA IF NOT EXISTS cleaned_version;
GRANT USAGE ON SCHEMA cleaned_version TO debateai_billing_runtime;
GRANT USAGE ON SCHEMA cleaned_version TO debateai_rls_all_accounts;
GRANT USAGE ON SCHEMA cleaned_version TO debateai_runtime;
GRANT USAGE ON SCHEMA cleaned_version TO debateai_data_export_worker;
CREATE SCHEMA IF NOT EXISTS erasure_cleaned_version;
GRANT USAGE ON SCHEMA erasure_cleaned_version TO debateai_erasure_runtime;

-- 1. The proposals ----------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS cleaned_version.proposal (
  proposal_id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  round integer NOT NULL CONSTRAINT proposal_round_check CHECK (round BETWEEN 1 AND 100000),
  answer_id text NOT NULL CONSTRAINT proposal_answer_id_check CHECK (char_length(answer_id) BETWEEN 1 AND 200),
  answer_version integer NOT NULL CONSTRAINT proposal_answer_version_check CHECK (answer_version >= 1),
  copy_digest text NOT NULL CONSTRAINT proposal_copy_digest_check CHECK (copy_digest ~ '^[0-9a-f]{64}$'),
  debate_stand text NOT NULL CONSTRAINT proposal_debate_stand_check CHECK (debate_stand ~ '^[0-9a-f]{64}$'),
  -- Which kinds of text did not pass the check, and which rule each was named for: codes only (cleaned_version.refused_codes).
  refused jsonb NOT NULL,
  possibly_illegal boolean NOT NULL,
  -- Which wording and stand-ins the version is made with (packages/judgement CLEANED_VERSION_POLICY): kept answers fit only those.
  made_with text NOT NULL CONSTRAINT proposal_made_with_check CHECK (made_with ~ '^[A-Za-z0-9@.+:_-]+$' AND char_length(made_with) <= 300),
  state text NOT NULL CONSTRAINT proposal_state_check CHECK (state IN ('PREPARING','OFFERED','WORDS_CHECKING','ACCEPTED','KEPT_PRIVATE',
    'NOT_POSSIBLE','PUBLISHED','OUT_OF_DATE')),
  state_since timestamptz NOT NULL DEFAULT clock_timestamp(),
  opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  outcome text CONSTRAINT proposal_outcome_check CHECK (outcome IN ('READY','INCOMPLETE','NOTHING_TO_CHANGE','CANNOT','FOR_THE_TEAM')),
  -- What the AI calls came to, from the first one to the check of the person's own words: answers, sends (a call may be sent again), charge.
  calls integer NOT NULL DEFAULT 0 CONSTRAINT proposal_calls_check CHECK (calls >= 0),
  sends integer NOT NULL DEFAULT 0 CONSTRAINT proposal_sends_check CHECK (sends >= 0),
  -- The answers nothing could be made of: after so many, no version is looked for any more.
  useless_answers integer NOT NULL DEFAULT 0 CONSTRAINT proposal_useless_answers_check CHECK (useless_answers >= 0),
  spent_micros bigint NOT NULL DEFAULT 0 CONSTRAINT proposal_spent_check CHECK (spent_micros >= 0),
  -- The copy the person's yes is for, and once it is public, where.
  accepted_digest text CONSTRAINT proposal_accepted_digest_check CHECK (accepted_digest ~ '^[0-9a-f]{64}$'),
  publication_ref uuid,
  -- The cleaned copy this proposal gave, when the check refused that too: the same words are not asked about again.
  refused_digest text CONSTRAINT proposal_refused_digest_check CHECK (refused_digest ~ '^[0-9a-f]{64}$'),
  -- The site's work on it while it is prepared: which server has it and until when, when it is next looked at, how often it was tried.
  try_id uuid,
  try_until timestamptz,
  next_try_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  tries integer NOT NULL DEFAULT 0 CONSTRAINT proposal_tries_check CHECK (tries >= 0),
  content_ciphertext jsonb CONSTRAINT proposal_content_size CHECK (octet_length(content_ciphertext::text) <= 4194304),
  content_attestation bytea,
  CONSTRAINT proposal_one_per_round UNIQUE (run_id, round),
  CONSTRAINT proposal_shape CHECK (
    (content_ciphertext IS NULL) = (content_attestation IS NULL)
    AND (content_ciphertext IS NOT NULL) = (state IN ('OFFERED','WORDS_CHECKING','ACCEPTED','KEPT_PRIVATE','PUBLISHED'))
    AND (state = 'OUT_OF_DATE' OR (outcome IS NULL) = (state = 'PREPARING'))
    AND (content_ciphertext IS NULL OR outcome IN ('READY','INCOMPLETE'))
    AND (state <> 'NOT_POSSIBLE' OR outcome IN ('NOTHING_TO_CHANGE','CANNOT','FOR_THE_TEAM'))
    AND (accepted_digest IS NOT NULL) = (state IN ('ACCEPTED','PUBLISHED'))
    AND (publication_ref IS NOT NULL) = (state = 'PUBLISHED')
    AND (try_id IS NULL) = (try_until IS NULL))
);
-- One current proposal per debate; the account's cascade.
CREATE UNIQUE INDEX IF NOT EXISTS proposal_current ON cleaned_version.proposal (run_id) WHERE state <> 'OUT_OF_DATE';
CREATE INDEX IF NOT EXISTS proposal_owner ON cleaned_version.proposal (owner_ref);
CREATE INDEX IF NOT EXISTS proposal_due ON cleaned_version.proposal (next_try_at) WHERE state = 'PREPARING';
SELECT core.install_truncate_guard('cleaned_version.proposal');

-- call_key: which call of the preparing an answer is for (packages/judgement cleaned-version.ts), as `propose:1` or `check:2`.
CREATE TABLE IF NOT EXISTS cleaned_version.part_answer (
  proposal_id uuid NOT NULL REFERENCES cleaned_version.proposal(proposal_id) ON DELETE CASCADE,
  call_key text NOT NULL CONSTRAINT part_answer_call_key_check CHECK (call_key ~ '^[a-z0-9:-]{1,64}$'),
  run_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb NOT NULL CONSTRAINT part_answer_content_size CHECK (octet_length(content_ciphertext::text) <= 2097152),
  content_attestation bytea NOT NULL,
  CONSTRAINT part_answer_pkey PRIMARY KEY (proposal_id, call_key)
);
SELECT core.install_truncate_guard('cleaned_version.part_answer');

CREATE TABLE IF NOT EXISTS cleaned_version.answer (
  answer_id uuid PRIMARY KEY,
  proposal_id uuid NOT NULL REFERENCES cleaned_version.proposal(proposal_id) ON DELETE CASCADE,
  run_id uuid NOT NULL,
  answer_no integer NOT NULL CONSTRAINT answer_no_check CHECK (answer_no BETWEEN 1 AND 100000),
  kind text NOT NULL CONSTRAINT answer_kind_check CHECK (kind IN ('TAKEN','OWN_WORDS','KEPT_PRIVATE')),
  -- The exact copy this answer would publish.
  cleaned_digest text CONSTRAINT answer_cleaned_digest_check CHECK (cleaned_digest ~ '^[0-9a-f]{64}$'),
  answered_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- The check of the person's own words, and when they did not pass, the codes it named (cleaned_version.refused_codes).
  words_result text CONSTRAINT answer_words_result_check CHECK (words_result IN ('PASSED','REFUSED')),
  words_refused jsonb,
  words_checked_at timestamptz,
  content_ciphertext jsonb CONSTRAINT answer_content_size CHECK (octet_length(content_ciphertext::text) <= 1048576),
  content_attestation bytea,
  CONSTRAINT answer_one_per_no UNIQUE (proposal_id, answer_no),
  CONSTRAINT answer_shape CHECK (
    (content_ciphertext IS NULL) = (content_attestation IS NULL)
    AND (content_ciphertext IS NULL OR kind = 'OWN_WORDS')
    AND (cleaned_digest IS NULL) = (kind = 'KEPT_PRIVATE')
    AND (words_result IS NULL OR kind = 'OWN_WORDS')
    AND (words_result IS NULL) = (words_checked_at IS NULL)
    AND (words_refused IS NOT NULL) = (words_result IS NOT DISTINCT FROM 'REFUSED'))
);
SELECT core.install_truncate_guard('cleaned_version.answer');

-- No account is named: the mark stays when an account is erased and its public debate stays.
CREATE TABLE IF NOT EXISTS cleaned_version.public_mark (
  publication_ref uuid PRIMARY KEY REFERENCES serve.publication_snapshot(publication_ref),
  run_id uuid NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb NOT NULL CONSTRAINT public_mark_content_check CHECK (
    jsonb_typeof(content_ciphertext) = 'object'
    AND content_ciphertext->>'v' = '1'
    AND content_ciphertext->>'keyId' = 'publication-snapshot:' || publication_ref::text || ':v1'
    AND length(content_ciphertext->>'nonce') > 0
    AND length(content_ciphertext->>'ct') > 0
    AND length(content_ciphertext->>'tag') > 0
    AND octet_length(content_ciphertext::text) <= 1048576)
);
CREATE INDEX IF NOT EXISTS public_mark_run ON cleaned_version.public_mark (run_id);
SELECT core.install_truncate_guard('cleaned_version.public_mark');

-- 2. What a row may hold --------------------------------------------------------------------------------------------------
-- The codes a check names, and nothing else: [{"kind": ..., "refusedFor": [...]}, ...] (packages/judgement CleanRefusal). Any other member,
-- or a word that is not one of these, is refused, so no text can be kept here by mistake.
CREATE OR REPLACE FUNCTION cleaned_version.refused_codes(p_refused jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN p_refused IS NULL OR pg_catalog.jsonb_typeof(p_refused) <> 'array' OR pg_catalog.jsonb_array_length(p_refused) NOT BETWEEN 1 AND 5
    THEN false
    ELSE COALESCE((SELECT pg_catalog.bool_and(CASE WHEN pg_catalog.jsonb_typeof(one.item) <> 'object'
        OR one.item - 'kind' - 'refusedFor' <> '{}'::jsonb OR pg_catalog.jsonb_typeof(one.item->'refusedFor') IS DISTINCT FROM 'array' THEN false
      ELSE COALESCE(one.item->>'kind' IN ('QUESTION','SUMMARY','ARGUMENTS','REVIEWS','STORY'), false)
        AND pg_catalog.jsonb_array_length(one.item->'refusedFor') BETWEEN 1 AND 3
        AND one.item->'refusedFor' <@ '["PERSONAL","CONTENT","UNSURE"]'::jsonb END)
      FROM pg_catalog.jsonb_array_elements(p_refused) AS one(item)), false) END
$$;

-- Sealed content as 0242's late work holds it: under the debate's own key, attested for this carrier and this row, and only while the
-- debate's content is live.
CREATE OR REPLACE FUNCTION cleaned_version.enforce_content() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_secret bytea;
  v_expected bytea;
  v_row jsonb := pg_catalog.to_jsonb(NEW);
  v_key text := CASE TG_TABLE_NAME WHEN 'proposal' THEN v_row->>'proposal_id' WHEN 'answer' THEN v_row->>'answer_id'
    ELSE (v_row->>'proposal_id') || ':' || (v_row->>'call_key') END;
BEGIN
  IF NEW.content_ciphertext IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.content_ciphertext IS NOT DISTINCT FROM OLD.content_ciphertext
    AND NEW.content_attestation IS NOT DISTINCT FROM OLD.content_attestation THEN RETURN NEW; END IF;
  IF NOT COALESCE(core.run_uses_content_encryption(NEW.run_id), false) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_ENCRYPTION_REQUIRED';
  END IF;
  IF NOT core.run_private_content_is_live(NEW.run_id) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PRIVATE_CONTENT_ERASED';
  END IF;
  IF NOT core.is_content_envelope(NEW.content_ciphertext)
    OR NEW.content_attestation IS NULL OR pg_catalog.octet_length(NEW.content_attestation) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CONTENT_ATTESTATION_REQUIRED';
  END IF;
  SELECT secret.secret INTO v_secret FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = NEW.run_id;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CONTENT_ATTESTATION_SECRET_UNRESOLVED'; END IF;
  v_expected := audit_crypto_internal.hmac(
    core.content_envelope_attestation_bytes(NEW.run_id, 'cleaned_version.' || TG_TABLE_NAME, v_key, 'content_ciphertext', NEW.content_ciphertext),
    v_secret, 'sha256');
  IF audit_crypto_internal.digest(NEW.content_attestation, 'sha256') <> audit_crypto_internal.digest(v_expected, 'sha256') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CONTENT_ATTESTATION_INVALID';
  END IF;
  NEW.content_attestation := v_expected;
  RETURN NEW;
END
$$;

-- What a proposal was made from never changes, its text is written once and may only go, and one that is out of date stays so.
CREATE OR REPLACE FUNCTION cleaned_version.guard_proposal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF (NEW.proposal_id, NEW.run_id, NEW.owner_ref, NEW.round, NEW.answer_id, NEW.answer_version, NEW.copy_digest, NEW.debate_stand, NEW.refused,
      NEW.possibly_illegal, NEW.made_with, NEW.opened_at)
      IS DISTINCT FROM (OLD.proposal_id, OLD.run_id, OLD.owner_ref, OLD.round, OLD.answer_id, OLD.answer_version, OLD.copy_digest,
        OLD.debate_stand, OLD.refused, OLD.possibly_illegal, OLD.made_with, OLD.opened_at)
    OR (OLD.outcome IS NOT NULL AND NEW.outcome IS DISTINCT FROM OLD.outcome)
    OR (OLD.refused_digest IS NOT NULL AND NEW.refused_digest IS DISTINCT FROM OLD.refused_digest)
    OR (OLD.content_ciphertext IS NOT NULL AND NEW.content_ciphertext IS NOT NULL AND NEW.content_ciphertext <> OLD.content_ciphertext)
    OR NEW.calls < OLD.calls OR NEW.sends < OLD.sends OR NEW.useless_answers < OLD.useless_answers OR NEW.spent_micros < OLD.spent_micros
    OR (OLD.state = 'OUT_OF_DATE' AND NEW IS DISTINCT FROM OLD) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CLEANED_VERSION_FIXED';
  END IF;
  RETURN NEW;
END
$$;

-- An answer is written once: the check of own words fills its result once, and their text may only go.
CREATE OR REPLACE FUNCTION cleaned_version.guard_answer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF (NEW.answer_id, NEW.proposal_id, NEW.run_id, NEW.answer_no, NEW.kind, NEW.cleaned_digest, NEW.answered_at)
      IS DISTINCT FROM (OLD.answer_id, OLD.proposal_id, OLD.run_id, OLD.answer_no, OLD.kind, OLD.cleaned_digest, OLD.answered_at)
    OR (OLD.words_result IS NOT NULL AND (NEW.words_result, NEW.words_refused, NEW.words_checked_at)
      IS DISTINCT FROM (OLD.words_result, OLD.words_refused, OLD.words_checked_at))
    OR (NEW.content_ciphertext IS NOT NULL AND NEW.content_ciphertext IS DISTINCT FROM OLD.content_ciphertext) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CLEANED_VERSION_FIXED';
  END IF;
  RETURN NEW;
END
$$;

-- An AI's answer and a page's mark are written once.
CREATE OR REPLACE FUNCTION cleaned_version.guard_written_once() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CLEANED_VERSION_FIXED';
END
$$;

DROP TRIGGER IF EXISTS aaa_enforce_content ON cleaned_version.proposal;
CREATE TRIGGER aaa_enforce_content BEFORE INSERT OR UPDATE ON cleaned_version.proposal
FOR EACH ROW EXECUTE FUNCTION cleaned_version.enforce_content();
DROP TRIGGER IF EXISTS guard_proposal ON cleaned_version.proposal;
CREATE TRIGGER guard_proposal BEFORE UPDATE ON cleaned_version.proposal
FOR EACH ROW EXECUTE FUNCTION cleaned_version.guard_proposal();
DROP TRIGGER IF EXISTS aaa_enforce_content ON cleaned_version.part_answer;
CREATE TRIGGER aaa_enforce_content BEFORE INSERT ON cleaned_version.part_answer
FOR EACH ROW EXECUTE FUNCTION cleaned_version.enforce_content();
DROP TRIGGER IF EXISTS guard_part_answer ON cleaned_version.part_answer;
CREATE TRIGGER guard_part_answer BEFORE UPDATE ON cleaned_version.part_answer
FOR EACH ROW EXECUTE FUNCTION cleaned_version.guard_written_once();
DROP TRIGGER IF EXISTS aaa_enforce_content ON cleaned_version.answer;
CREATE TRIGGER aaa_enforce_content BEFORE INSERT ON cleaned_version.answer
FOR EACH ROW EXECUTE FUNCTION cleaned_version.enforce_content();
DROP TRIGGER IF EXISTS guard_answer ON cleaned_version.answer;
CREATE TRIGGER guard_answer BEFORE UPDATE ON cleaned_version.answer
FOR EACH ROW EXECUTE FUNCTION cleaned_version.guard_answer();
DROP TRIGGER IF EXISTS guard_public_mark ON cleaned_version.public_mark;
CREATE TRIGGER guard_public_mark BEFORE UPDATE ON cleaned_version.public_mark
FOR EACH ROW EXECUTE FUNCTION cleaned_version.guard_written_once();

-- 3. What the other functions ask (no login's) -------------------------------------------------------------------------------
-- One debate's writers one after another, its erasure among them: a write that comes while a deletion commits waits, then finds the
-- debate erased; a deletion that comes while a write commits waits, then deletes what it wrote.
CREATE OR REPLACE FUNCTION cleaned_version.lock_debate(p_run_id uuid) RETURNS void
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cleaned-version:' || p_run_id::text, 0))
$$;

-- Which version of itself a debate is at: its answers, its stories, what digs and their climbs wrote on its paths, and its main answer's
-- later versions, and what a review changed on a public page of it (the steps that change what it shows, 0150). Ids and codes, read as one
-- digest. A team's yes or no before a publish is no change of the debate, and is not in it.
CREATE OR REPLACE FUNCTION cleaned_version.stand_of(p_run_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(p_run_id,
    (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(answer.answer_id, answer.answer_version) ORDER BY answer.answer_id, answer.answer_version)
      FROM serve.answer AS answer WHERE answer.run_id = p_run_id),
    (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(story.story_id, story.outcome) ORDER BY story.story_id)
      FROM serve.answer_story AS story WHERE story.run_id = p_run_id),
    (SELECT pg_catalog.jsonb_agg(dug.rewrite_id ORDER BY dug.rewrite_id) FROM identity.path_rewrite AS dug WHERE dug.parent_run_id = p_run_id),
    (SELECT pg_catalog.jsonb_agg(climbed.update_id ORDER BY climbed.update_id) FROM identity.path_update AS climbed WHERE climbed.parent_run_id = p_run_id),
    (SELECT pg_catalog.jsonb_agg(main.update_id ORDER BY main.update_id) FROM identity.main_answer_update AS main WHERE main.run_id = p_run_id),
    (SELECT pg_catalog.jsonb_agg(reviewed.event_id ORDER BY reviewed.event_id) FROM identity.public_review_event AS reviewed
      JOIN serve.publication_snapshot AS page ON page.publication_ref = reviewed.publication_ref WHERE page.run_id = p_run_id
        AND reviewed.action IN ('REMOVE_DIG','PUT_BACK','CORRECT','HIDE_REPORT'))
  )::text, 'UTF8')), 'hex')
$$;

-- Marks a debate's current proposal out of date and drops every text it held: the version, the AIs' answers and the person's own words.
CREATE OR REPLACE FUNCTION cleaned_version.drop_texts(p_proposal_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  DELETE FROM cleaned_version.part_answer AS part WHERE part.proposal_id = p_proposal_id;
  UPDATE cleaned_version.answer AS said SET content_ciphertext = NULL, content_attestation = NULL
    WHERE said.proposal_id = p_proposal_id AND said.content_ciphertext IS NOT NULL;
  UPDATE cleaned_version.proposal AS old SET state = 'OUT_OF_DATE', state_since = clock_timestamp(), content_ciphertext = NULL,
    content_attestation = NULL, accepted_digest = NULL, publication_ref = NULL
    WHERE old.proposal_id = p_proposal_id AND old.state <> 'OUT_OF_DATE';
END
$$;

-- 4. The site's own work ----------------------------------------------------------------------------------------------------
-- Read BEFORE the copy is built, so a dig that lands while it is built is noticed. Null: the debate is erased or being deleted, or its
-- account is not active. A debate is being deleted from its person's press on (0295), long before it is erased: every function here that
-- works on a debate asks 0296's core.publish_request_debate_leaving beside the erasure, so nothing is prepared, offered or published then.
CREATE OR REPLACE FUNCTION cleaned_version.read_stand(p_run_id uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT CASE WHEN identity.web_evidence_run_owner(p_run_id) IS NOT NULL AND NOT core.publish_request_debate_leaving(p_run_id) THEN cleaned_version.stand_of(p_run_id) END
$$;

-- A refused debate asks for a cleaned version. The current proposal answers when it is for this version of the debate and covers what was
-- refused now; else it goes out of date and a new round opens. {outcome, proposal_id, round}:
--   NEW, RESUMED       prepare it (RESUMED: with the answers already kept).
--   OFFERED            it is there for the person: ready before, kept private before, or published and taken down since. No new call.
--   WORDS_CHECKING, ACCEPTED, NOT_POSSIBLE   as the state says; no new call.
--   CHANGED            the debate moved since p_debate_stand was read: read it again and build the copy again.
--   NOT_ALLOWED        no debate of a person's that could go public (erased, being deleted, a dig, public now, not under encryption).
-- p_refused_version: the digest of the CLEANED copy this debate's current proposal gives, when that is what the check refused, else null. That
-- proposal is no use any more, and the digest is kept with it. A new round opens; after two rounds for one copy no more is asked, and the answer is NOT_POSSIBLE.
CREATE OR REPLACE FUNCTION cleaned_version.begin(p_run_id uuid, p_new_proposal_id uuid, p_answer_id text, p_answer_version integer,
  p_copy_digest text, p_debate_stand text, p_refused jsonb, p_possibly_illegal boolean, p_made_with text, p_refused_version text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_owner uuid;
  v_now cleaned_version.proposal%ROWTYPE;
  v_round integer;
  v_over boolean := false;
BEGIN
  IF p_run_id IS NULL OR p_new_proposal_id IS NULL OR p_answer_id IS NULL OR p_answer_version IS NULL OR p_copy_digest IS NULL
    OR p_debate_stand IS NULL OR p_possibly_illegal IS NULL OR p_made_with IS NULL OR p_refused_version !~ '^[0-9a-f]{64}$' OR NOT cleaned_version.refused_codes(p_refused) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID';
  END IF;
  PERFORM cleaned_version.lock_debate(p_run_id);
  v_owner := identity.web_evidence_run_owner(p_run_id);
  IF v_owner IS NULL OR NOT COALESCE(core.run_uses_content_encryption(p_run_id), false) OR NOT core.run_private_content_is_live(p_run_id)
    OR identity.run_is_dig(p_run_id) OR core.current_publication_of_run(p_run_id) IS NOT NULL OR core.publish_request_debate_leaving(p_run_id) THEN
    RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_ALLOWED');
  END IF;
  IF cleaned_version.stand_of(p_run_id) <> p_debate_stand THEN RETURN pg_catalog.jsonb_build_object('outcome', 'CHANGED'); END IF;
  SELECT * INTO v_now FROM cleaned_version.proposal AS kept WHERE kept.run_id = p_run_id AND kept.state <> 'OUT_OF_DATE' FOR UPDATE;
  IF FOUND THEN
    IF p_refused_version IS NOT NULL AND v_now.refused_digest IS NULL AND v_now.copy_digest = p_copy_digest THEN
      UPDATE cleaned_version.proposal AS was SET refused_digest = p_refused_version WHERE was.proposal_id = v_now.proposal_id;
    END IF;
    IF NOT (p_refused_version IS NOT NULL AND v_now.state IN ('PREPARING','OFFERED','ACCEPTED'))
      AND v_now.owner_ref = v_owner AND v_now.copy_digest = p_copy_digest AND v_now.debate_stand = p_debate_stand
      -- A version made after its own cleaned copy was refused as possibly illegal covers the first refusal, which did not say that, too.
      AND (v_now.possibly_illegal OR NOT p_possibly_illegal) AND v_now.refused @> p_refused
      -- What is prepared covers this refusal and more. Answers kept, and a "no version can be made", fit only the wording they were asked with.
      AND (v_now.state NOT IN ('PREPARING','NOT_POSSIBLE') OR v_now.made_with = p_made_with) THEN
      IF v_now.state IN ('KEPT_PRIVATE','PUBLISHED') THEN
        UPDATE cleaned_version.proposal AS again SET state = 'OFFERED', state_since = clock_timestamp(), accepted_digest = NULL,
          publication_ref = NULL WHERE again.proposal_id = v_now.proposal_id;
        v_now.state := 'OFFERED';
      END IF;
      RETURN pg_catalog.jsonb_build_object('outcome', CASE v_now.state WHEN 'PREPARING' THEN 'RESUMED' ELSE v_now.state END,
        'proposal_id', v_now.proposal_id, 'round', v_now.round);
    END IF;
    PERFORM cleaned_version.drop_texts(v_now.proposal_id);
  END IF;
  SELECT COALESCE(pg_catalog.max(old.round), 0) + 1 INTO v_round FROM cleaned_version.proposal AS old WHERE old.run_id = p_run_id;
  v_over := p_refused_version IS NOT NULL AND (SELECT pg_catalog.count(*) FROM cleaned_version.proposal AS tried WHERE tried.run_id = p_run_id
    AND tried.copy_digest = p_copy_digest AND tried.made_with = p_made_with) >= 2;
  INSERT INTO cleaned_version.proposal (proposal_id, run_id, owner_ref, round, answer_id, answer_version, copy_digest, debate_stand, refused,
    possibly_illegal, made_with, state, outcome)
  VALUES (p_new_proposal_id, p_run_id, v_owner, v_round, p_answer_id, p_answer_version, p_copy_digest, p_debate_stand, p_refused,
    p_possibly_illegal, p_made_with, CASE WHEN v_over THEN 'NOT_POSSIBLE' ELSE 'PREPARING' END, CASE WHEN v_over THEN 'CANNOT' END);
  RETURN pg_catalog.jsonb_build_object('outcome', CASE WHEN v_over THEN 'NOT_POSSIBLE' ELSE 'NEW' END, 'proposal_id', p_new_proposal_id, 'round', v_round);
END
$$;

-- Locks a proposal the site works on: its row while its debate is live and unchanged. A change found here puts it out of date. No row:
-- it is not there, its debate is gone or being deleted, or it is out of date.
CREATE OR REPLACE FUNCTION cleaned_version.hold_proposal(p_proposal_id uuid) RETURNS SETOF cleaned_version.proposal
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_run uuid;
  v_kept cleaned_version.proposal%ROWTYPE;
BEGIN
  SELECT kept.run_id INTO v_run FROM cleaned_version.proposal AS kept WHERE kept.proposal_id = p_proposal_id;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM cleaned_version.lock_debate(v_run);
  SELECT * INTO v_kept FROM cleaned_version.proposal AS kept WHERE kept.proposal_id = p_proposal_id FOR UPDATE;
  IF NOT FOUND OR v_kept.state = 'OUT_OF_DATE' OR identity.web_evidence_run_owner(v_run) IS DISTINCT FROM v_kept.owner_ref
    OR NOT core.run_private_content_is_live(v_run) OR core.publish_request_debate_leaving(v_run) THEN RETURN; END IF;
  IF v_kept.state <> 'PUBLISHED' AND cleaned_version.stand_of(v_run) <> v_kept.debate_stand THEN
    PERFORM cleaned_version.drop_texts(p_proposal_id);
    RETURN;
  END IF;
  RETURN NEXT v_kept;
END
$$;

-- The debates whose version is prepared and whose turn it is, oldest first. One that another server works on is not among them.
CREATE OR REPLACE FUNCTION cleaned_version.read_due(p_limit integer) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(pg_catalog.array_agg(due.run_id ORDER BY due.next_try_at, due.run_id), ARRAY[]::uuid[]) FROM (
    SELECT kept.run_id, kept.next_try_at FROM cleaned_version.proposal AS kept WHERE kept.state = 'PREPARING' AND kept.next_try_at <= clock_timestamp()
      AND (kept.try_until IS NULL OR kept.try_until <= clock_timestamp()) AND NOT core.publish_request_debate_leaving(kept.run_id)
    ORDER BY kept.next_try_at, kept.run_id LIMIT LEAST(GREATEST(COALESCE(p_limit, 0), 0), 100)) AS due
$$;

-- One server at a time works on a proposal: it takes it for p_seconds and holds it before each call. A server that goes down leaves a hold
-- that runs out. {try_id, proposal_id, owner_ref, user_id, tries}, tries counting this one; null: not prepared, not due, taken, or over.
CREATE OR REPLACE FUNCTION cleaned_version.take_try(p_run_id uuid, p_seconds integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_kept cleaned_version.proposal%ROWTYPE;
  v_proposal uuid;
  v_try uuid := pg_catalog.gen_random_uuid();
BEGIN
  IF p_run_id IS NULL OR p_seconds IS NULL OR p_seconds NOT BETWEEN 1 AND 3600 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID'; END IF;
  SELECT kept.proposal_id INTO v_proposal FROM cleaned_version.proposal AS kept WHERE kept.run_id = p_run_id AND kept.state = 'PREPARING';
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO v_kept FROM cleaned_version.hold_proposal(v_proposal);
  IF NOT FOUND OR v_kept.state <> 'PREPARING' OR v_kept.next_try_at > clock_timestamp()
    OR (v_kept.try_until IS NOT NULL AND v_kept.try_until > clock_timestamp()) THEN RETURN NULL; END IF;
  UPDATE cleaned_version.proposal AS kept SET try_id = v_try, try_until = clock_timestamp() + pg_catalog.make_interval(secs => p_seconds), tries = kept.tries + 1
    WHERE kept.proposal_id = v_proposal;
  RETURN pg_catalog.jsonb_build_object('try_id', v_try, 'proposal_id', v_proposal, 'owner_ref', v_kept.owner_ref, 'tries', v_kept.tries + 1,
    'user_id', (SELECT account.user_id FROM identity."user" AS account WHERE account.owner_ref = v_kept.owner_ref));
END
$$;

-- False: the proposal is not this server's any more (deleted, changed, over, or taken by another): no further call leaves.
CREATE OR REPLACE FUNCTION cleaned_version.hold_try(p_proposal_id uuid, p_try_id uuid, p_seconds integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_kept cleaned_version.proposal%ROWTYPE;
BEGIN
  IF p_proposal_id IS NULL OR p_try_id IS NULL OR p_seconds IS NULL OR p_seconds NOT BETWEEN 1 AND 3600 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID';
  END IF;
  SELECT * INTO v_kept FROM cleaned_version.hold_proposal(p_proposal_id);
  IF NOT FOUND OR v_kept.state <> 'PREPARING' OR v_kept.try_id IS DISTINCT FROM p_try_id THEN RETURN false; END IF;
  UPDATE cleaned_version.proposal AS kept SET try_until = clock_timestamp() + pg_catalog.make_interval(secs => p_seconds) WHERE kept.proposal_id = p_proposal_id;
  RETURN true;
END
$$;

-- The try is over and the version not ready: looked at again after p_next_seconds.
CREATE OR REPLACE FUNCTION cleaned_version.end_try(p_proposal_id uuid, p_try_id uuid, p_next_seconds integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_proposal_id IS NULL OR p_try_id IS NULL OR p_next_seconds IS NULL OR p_next_seconds NOT BETWEEN 0 AND 86400 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID';
  END IF;
  UPDATE cleaned_version.proposal AS kept SET try_id = NULL, try_until = NULL,
    next_try_at = clock_timestamp() + pg_catalog.make_interval(secs => p_next_seconds)
    WHERE kept.proposal_id = p_proposal_id AND kept.try_id = p_try_id AND kept.state = 'PREPARING';
  RETURN FOUND;
END
$$;

-- One AI answer, kept the moment it is received, with the sends it took and its charge. RECORDED, ALREADY (the first stays, nothing is
-- counted twice), NOT_OPEN (not being prepared any more, or out of date).
CREATE OR REPLACE FUNCTION cleaned_version.record_part_answer(p_proposal_id uuid, p_call_key text, p_sends integer, p_spent_micros bigint,
  p_content jsonb, p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_kept cleaned_version.proposal%ROWTYPE;
BEGIN
  IF p_proposal_id IS NULL OR p_call_key IS NULL OR p_sends IS NULL OR p_sends < 1 OR p_spent_micros IS NULL OR p_spent_micros < 0 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID';
  END IF;
  SELECT * INTO v_kept FROM cleaned_version.hold_proposal(p_proposal_id);
  IF NOT FOUND OR v_kept.state <> 'PREPARING' THEN RETURN 'NOT_OPEN'; END IF;
  INSERT INTO cleaned_version.part_answer (proposal_id, call_key, run_id, content_ciphertext, content_attestation)
  VALUES (p_proposal_id, p_call_key, v_kept.run_id, p_content, p_attestation) ON CONFLICT (proposal_id, call_key) DO NOTHING;
  IF NOT FOUND THEN RETURN 'ALREADY'; END IF;
  UPDATE cleaned_version.proposal AS kept SET calls = kept.calls + 1, sends = kept.sends + p_sends, spent_micros = kept.spent_micros + p_spent_micros
    WHERE kept.proposal_id = p_proposal_id;
  RETURN 'RECORDED';
END
$$;

-- Sends that brought nothing to use, how many of them an AI did answer, and their charge. False: the proposal is over, nothing is counted.
CREATE OR REPLACE FUNCTION cleaned_version.note_unanswered(p_proposal_id uuid, p_sends integer, p_useless_answers integer, p_spent_micros bigint) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_proposal_id IS NULL OR p_sends IS NULL OR p_sends < 1 OR p_useless_answers IS NULL OR p_useless_answers NOT BETWEEN 0 AND p_sends
    OR p_spent_micros IS NULL OR p_spent_micros < 0 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID';
  END IF;
  UPDATE cleaned_version.proposal AS kept SET sends = kept.sends + p_sends, useless_answers = kept.useless_answers + p_useless_answers, spent_micros = kept.spent_micros + p_spent_micros
    WHERE kept.proposal_id = p_proposal_id AND kept.state <> 'OUT_OF_DATE';
  RETURN FOUND;
END
$$;

-- The version is ready (READY, INCOMPLETE: sealed content) or none can be made (the other outcomes: no content). The AIs' answers go with it.
-- STORED, NOT_OPEN (over, or the debate changed while it was made: nothing is offered).
CREATE OR REPLACE FUNCTION cleaned_version.finish(p_proposal_id uuid, p_outcome text, p_content jsonb, p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_kept cleaned_version.proposal%ROWTYPE;
BEGIN
  IF p_proposal_id IS NULL OR p_outcome IS NULL OR p_outcome NOT IN ('READY','INCOMPLETE','NOTHING_TO_CHANGE','CANNOT','FOR_THE_TEAM')
    OR (p_content IS NOT NULL) <> (p_outcome IN ('READY','INCOMPLETE')) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID';
  END IF;
  SELECT * INTO v_kept FROM cleaned_version.hold_proposal(p_proposal_id);
  IF NOT FOUND OR v_kept.state <> 'PREPARING' THEN RETURN 'NOT_OPEN'; END IF;
  UPDATE cleaned_version.proposal AS kept SET outcome = p_outcome, content_ciphertext = p_content, content_attestation = p_attestation,
    state = CASE WHEN p_content IS NULL THEN 'NOT_POSSIBLE' ELSE 'OFFERED' END, state_since = clock_timestamp()
    WHERE kept.proposal_id = p_proposal_id;
  DELETE FROM cleaned_version.part_answer AS part WHERE part.proposal_id = p_proposal_id;
  RETURN 'STORED';
END
$$;

-- A debate's current proposal whole, for the site's work: the kept AI answers, the version, and the person's own words that wait for their
-- check, each still sealed. Null: none, or the debate is erased or being deleted, or its account is not active. `changed`: the debate moved past it.
-- `made_before`: a version was looked for in this very text before. `useless_answers`: over every round for this text with this wording.
-- `refused_versions`: the cleaned copies of this very text that the check refused, by digest.
CREATE OR REPLACE FUNCTION cleaned_version.read_current(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.jsonb_build_object('proposal_id', kept.proposal_id, 'run_id', kept.run_id, 'owner_ref', kept.owner_ref, 'round', kept.round,
    'answer_id', kept.answer_id, 'answer_version', kept.answer_version, 'copy_digest', kept.copy_digest, 'debate_stand', kept.debate_stand,
    'refused', kept.refused, 'possibly_illegal', kept.possibly_illegal, 'made_with', kept.made_with, 'state', kept.state,
    'state_since', kept.state_since, 'outcome', kept.outcome, 'calls', kept.calls, 'sends', kept.sends, 'spent_micros', kept.spent_micros,
    'made_before', EXISTS (SELECT 1 FROM cleaned_version.proposal AS earlier WHERE earlier.run_id = kept.run_id AND earlier.round < kept.round
      AND earlier.copy_digest = kept.copy_digest),
    'useless_answers', (SELECT COALESCE(pg_catalog.sum(every_round.useless_answers), 0) FROM cleaned_version.proposal AS every_round
      WHERE every_round.run_id = kept.run_id AND every_round.copy_digest = kept.copy_digest AND every_round.made_with = kept.made_with),
    'refused_versions', COALESCE((SELECT pg_catalog.jsonb_agg(DISTINCT every_round.refused_digest) FROM cleaned_version.proposal AS every_round
      WHERE every_round.run_id = kept.run_id AND every_round.copy_digest = kept.copy_digest AND every_round.refused_digest IS NOT NULL), '[]'::jsonb),
    'accepted_digest', kept.accepted_digest, 'publication_ref', kept.publication_ref,
    'changed', kept.state <> 'PUBLISHED' AND cleaned_version.stand_of(kept.run_id) <> kept.debate_stand,
    'content', kept.content_ciphertext,
    'part_answers', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('call_key', part.call_key, 'content', part.content_ciphertext)
      ORDER BY part.recorded_at, part.call_key) FROM cleaned_version.part_answer AS part WHERE part.proposal_id = kept.proposal_id), '[]'::jsonb),
    'words', (SELECT pg_catalog.jsonb_build_object('answer_id', said.answer_id, 'cleaned_digest', said.cleaned_digest, 'result', said.words_result,
        'content', said.content_ciphertext)
      FROM cleaned_version.answer AS said WHERE said.proposal_id = kept.proposal_id AND kept.state IN ('WORDS_CHECKING','ACCEPTED','PUBLISHED')
        AND said.kind = 'OWN_WORDS' AND said.answer_no = (SELECT pg_catalog.max(last.answer_no) FROM cleaned_version.answer AS last
          WHERE last.proposal_id = kept.proposal_id)))
  FROM cleaned_version.proposal AS kept WHERE kept.run_id = p_run_id AND kept.state <> 'OUT_OF_DATE'
    AND identity.web_evidence_run_owner(p_run_id) = kept.owner_ref AND core.run_private_content_is_live(p_run_id)
    AND NOT core.publish_request_debate_leaving(p_run_id)
$$;

-- The check of the person's own words ended. ACCEPTED (they passed: the yes was theirs already), REFUSED (back to the person, with the
-- codes), NOT_OPEN (these words wait for no check any more, or the debate changed).
CREATE OR REPLACE FUNCTION cleaned_version.record_words_result(p_proposal_id uuid, p_answer_id uuid, p_refused jsonb, p_calls integer, p_sends integer,
  p_spent_micros bigint) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_kept cleaned_version.proposal%ROWTYPE;
  v_said cleaned_version.answer%ROWTYPE;
BEGIN
  IF p_proposal_id IS NULL OR p_answer_id IS NULL OR p_calls IS NULL OR p_calls < 0 OR p_sends IS NULL OR p_sends < 0
    OR p_spent_micros IS NULL OR p_spent_micros < 0 OR (p_refused IS NOT NULL AND NOT cleaned_version.refused_codes(p_refused)) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID';
  END IF;
  SELECT * INTO v_kept FROM cleaned_version.hold_proposal(p_proposal_id);
  IF NOT FOUND OR v_kept.state <> 'WORDS_CHECKING' THEN RETURN 'NOT_OPEN'; END IF;
  SELECT * INTO v_said FROM cleaned_version.answer AS said WHERE said.proposal_id = p_proposal_id ORDER BY said.answer_no DESC LIMIT 1;
  IF v_said.answer_id <> p_answer_id OR v_said.kind <> 'OWN_WORDS' OR v_said.words_result IS NOT NULL THEN RETURN 'NOT_OPEN'; END IF;
  UPDATE cleaned_version.answer AS said SET words_result = CASE WHEN p_refused IS NULL THEN 'PASSED' ELSE 'REFUSED' END, words_refused = p_refused,
    words_checked_at = clock_timestamp() WHERE said.answer_id = p_answer_id;
  UPDATE cleaned_version.proposal AS kept SET state = CASE WHEN p_refused IS NULL THEN 'ACCEPTED' ELSE 'OFFERED' END, state_since = clock_timestamp(),
    accepted_digest = CASE WHEN p_refused IS NULL THEN v_said.cleaned_digest END,
    calls = kept.calls + p_calls, sends = kept.sends + p_sends, spent_micros = kept.spent_micros + p_spent_micros
    WHERE kept.proposal_id = p_proposal_id;
  RETURN CASE WHEN p_refused IS NULL THEN 'ACCEPTED' ELSE 'REFUSED' END;
END
$$;

-- The caller built the debate's copy again: a proposal made from another copy goes out of date. True when one did.
CREATE OR REPLACE FUNCTION cleaned_version.mark_out_of_date(p_run_id uuid, p_copy_digest text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_proposal uuid;
BEGIN
  IF p_run_id IS NULL OR p_copy_digest IS NULL OR p_copy_digest !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID';
  END IF;
  PERFORM cleaned_version.lock_debate(p_run_id);
  SELECT kept.proposal_id INTO v_proposal FROM cleaned_version.proposal AS kept WHERE kept.run_id = p_run_id
    AND kept.state NOT IN ('OUT_OF_DATE','PUBLISHED') AND (kept.copy_digest <> p_copy_digest OR kept.debate_stand <> cleaned_version.stand_of(p_run_id));
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM cleaned_version.drop_texts(v_proposal);
  RETURN true;
END
$$;

-- Whether exactly this cleaned copy, made from exactly this copy of the debate, may be published now: the person said yes to it and the
-- debate has not moved since. Asked before a publication key is made; mark_published asks it again.
CREATE OR REPLACE FUNCTION cleaned_version.may_publish(p_proposal_id uuid, p_copy_digest text, p_cleaned_digest text) RETURNS boolean
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM cleaned_version.hold_proposal(p_proposal_id) AS kept WHERE kept.state = 'ACCEPTED'
    AND kept.copy_digest = p_copy_digest AND kept.accepted_digest = p_cleaned_digest)
$$;

-- IN THE TRANSACTION THAT PUBLISHES, after its own publish: the proposal is public there, and the page's mark is kept. It answers only when
-- everything holds and otherwise raises 55000 CLEANED_VERSION_NOT_PUBLISHABLE, so the publish it stands beside is undone with it: a version
-- without the person's yes, or of a debate that moved, never goes public.
CREATE OR REPLACE FUNCTION cleaned_version.mark_published(p_proposal_id uuid, p_publication_ref uuid, p_copy_digest text, p_cleaned_digest text,
  p_mark_ciphertext jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_kept cleaned_version.proposal%ROWTYPE;
BEGIN
  SELECT * INTO v_kept FROM cleaned_version.hold_proposal(p_proposal_id);
  IF NOT FOUND OR v_kept.state <> 'ACCEPTED' OR v_kept.copy_digest IS DISTINCT FROM p_copy_digest
    OR v_kept.accepted_digest IS DISTINCT FROM p_cleaned_digest OR p_publication_ref IS NULL
    OR core.current_publication_of_run(v_kept.run_id) IS DISTINCT FROM p_publication_ref THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='CLEANED_VERSION_NOT_PUBLISHABLE';
  END IF;
  UPDATE cleaned_version.proposal AS kept SET state = 'PUBLISHED', state_since = clock_timestamp(), publication_ref = p_publication_ref
    WHERE kept.proposal_id = p_proposal_id;
  INSERT INTO cleaned_version.public_mark (publication_ref, run_id, content_ciphertext) VALUES (p_publication_ref, v_kept.run_id, p_mark_ciphertext);
END
$$;

-- The sweep's tidying, a page of debates at a time in order of run: a debate that moved past its proposal, one that is erased (which the
-- release before does not clear itself), and a mark whose page is no longer public. {moved, last}: `last` is where the next look starts,
-- null at the end.
CREATE OR REPLACE FUNCTION cleaned_version.settle(p_after uuid, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_run uuid;
  v_last uuid;
  v_seen integer := 0;
  v_moved integer := 0;
  v_step integer;
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID'; END IF;
  FOR v_run IN SELECT found.run_id FROM (SELECT kept.run_id FROM cleaned_version.proposal AS kept
      UNION SELECT mark.run_id FROM cleaned_version.public_mark AS mark) AS found
    WHERE p_after IS NULL OR found.run_id > p_after ORDER BY found.run_id LIMIT p_limit LOOP
    v_seen := v_seen + 1;
    v_last := v_run;
    PERFORM cleaned_version.lock_debate(v_run);
    IF EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS erased WHERE erased.run_id = v_run) THEN
      DELETE FROM cleaned_version.proposal AS gone WHERE gone.run_id = v_run;
      GET DIAGNOSTICS v_step = ROW_COUNT;
      v_moved := v_moved + v_step;
    ELSE
      PERFORM cleaned_version.drop_texts(kept.proposal_id) FROM cleaned_version.proposal AS kept WHERE kept.run_id = v_run
        AND kept.state NOT IN ('OUT_OF_DATE','PUBLISHED') AND kept.debate_stand <> cleaned_version.stand_of(v_run);
      GET DIAGNOSTICS v_step = ROW_COUNT;
      v_moved := v_moved + v_step;
    END IF;
    DELETE FROM cleaned_version.public_mark AS mark WHERE mark.run_id = v_run
      AND mark.publication_ref IS DISTINCT FROM core.current_publication_of_run(v_run);
    GET DIAGNOSTICS v_step = ROW_COUNT;
    v_moved := v_moved + v_step;
  END LOOP;
  RETURN pg_catalog.jsonb_build_object('moved', v_moved, 'last', CASE WHEN v_seen = p_limit THEN v_last END);
END
$$;

-- What an open page is told of, beside 0276's marks (apps/api live/marks.ts): a proposal that moved. A digest of codes and times.
CREATE OR REPLACE FUNCTION cleaned_version.read_list_marks(p_owner_refs uuid[]) RETURNS TABLE (owner_ref uuid, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT kept.owner_ref, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(
      kept.run_id, kept.state) ORDER BY kept.run_id)::text, 'UTF8')), 'hex')
  FROM cleaned_version.proposal AS kept WHERE kept.owner_ref = ANY (p_owner_refs) AND kept.state <> 'OUT_OF_DATE' GROUP BY kept.owner_ref
$$;
CREATE OR REPLACE FUNCTION cleaned_version.read_debate_marks(p_owner_refs uuid[], p_run_ids uuid[]) RETURNS TABLE (owner_ref uuid, run_id uuid, mark text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog SET timezone='UTC' AS $$
  SELECT kept.owner_ref, kept.run_id, pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_array(
      kept.round, kept.state, kept.state_since)::text, 'UTF8')), 'hex')
  FROM (SELECT DISTINCT pair.owner, pair.run FROM ROWS FROM (pg_catalog.unnest(p_owner_refs), pg_catalog.unnest(p_run_ids)) AS pair(owner, run)) AS asked
  JOIN cleaned_version.proposal AS kept ON kept.run_id = asked.run AND kept.owner_ref = asked.owner
  WHERE kept.round = (SELECT pg_catalog.max(newest.round) FROM cleaned_version.proposal AS newest WHERE newest.run_id = asked.run)
$$;

-- 5. The owner -----------------------------------------------------------------------------------------------------------------
-- The newest proposal of the person's own debate, still sealed. Null: none, or not theirs to read. One the debate has moved past reads
-- OUT_OF_DATE with no text, whether or not anything marked it yet. `tries_left`: how many times own words may still be sent.
-- `open_press_digest`: the copy their press of Make public that is open now is bound to; null when none is.
CREATE OR REPLACE FUNCTION cleaned_version.read_own(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT pg_catalog.jsonb_build_object('proposal_id', kept.proposal_id, 'round', kept.round, 'state', shown.state, 'state_since', kept.state_since,
    'outcome', kept.outcome, 'calls', kept.calls, 'spent_micros', kept.spent_micros, 'copy_digest', kept.copy_digest,
    'publication_ref', kept.publication_ref, 'accepted_digest', kept.accepted_digest,
    'open_press_digest', (SELECT press.public_copy_digest FROM identity.publish_request AS press
      WHERE press.run_id = kept.run_id AND press.owner_ref = kept.owner_ref AND press.ended_at IS NULL),
    'content', CASE WHEN shown.state <> 'OUT_OF_DATE' THEN kept.content_ciphertext END,
    'tries_left', 3 - (SELECT pg_catalog.count(*)::integer FROM cleaned_version.answer AS tried
      WHERE tried.proposal_id = kept.proposal_id AND tried.words_result = 'REFUSED'),
    'words', CASE WHEN shown.state <> 'OUT_OF_DATE' THEN (SELECT pg_catalog.jsonb_build_object('answer_id', said.answer_id,
        'answered_at', said.answered_at, 'result', said.words_result, 'refused', said.words_refused, 'content', said.content_ciphertext)
      FROM cleaned_version.answer AS said WHERE said.proposal_id = kept.proposal_id AND said.kind = 'OWN_WORDS' ORDER BY said.answer_no DESC LIMIT 1) END)
  FROM cleaned_version.proposal AS kept
    CROSS JOIN LATERAL (SELECT CASE WHEN kept.state <> 'PUBLISHED' AND cleaned_version.stand_of(kept.run_id) <> kept.debate_stand
      THEN 'OUT_OF_DATE' ELSE kept.state END AS state) AS shown
  WHERE identity.request_owner_matches(p_owner_ref) AND identity.page_memory_run_owned(p_owner_ref, p_run_id)
    AND core.run_private_content_is_live(p_run_id) AND NOT core.publish_request_debate_leaving(p_run_id) AND kept.run_id = p_run_id AND kept.owner_ref = p_owner_ref
  ORDER BY kept.round DESC LIMIT 1
$$;

-- For a page of the person's own list (at most 256 debates): those with a version that waits for their answer.
CREATE OR REPLACE FUNCTION cleaned_version.read_own_list(p_owner_ref uuid, p_run_ids uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT COALESCE(pg_catalog.array_agg(kept.run_id ORDER BY kept.run_id), ARRAY[]::uuid[]) FROM cleaned_version.proposal AS kept
  WHERE identity.request_owner_matches(p_owner_ref) AND pg_catalog.cardinality(p_run_ids) <= 256 AND kept.run_id = ANY (p_run_ids)
    AND kept.owner_ref = p_owner_ref AND kept.state = 'OFFERED' AND kept.outcome = 'READY' AND core.run_private_content_is_live(kept.run_id)
    AND NOT core.publish_request_debate_leaving(kept.run_id) AND cleaned_version.stand_of(kept.run_id) = kept.debate_stand
$$;

-- The person answers the version they were shown. p_answer_id: chosen by the caller, so the same press sent twice is one answer.
-- p_copy_digest: the debate's copy as the caller builds it now. p_cleaned_digest: the exact copy the answer would publish (none for
-- KEPT_PRIVATE). Own words come sealed.
--   RECORDED        TAKEN: accepted. OWN_WORDS: they wait for their check. KEPT_PRIVATE: the debate stays private.
--   ALREADY         this very answer is kept.
--   OUT_OF_DATE     the debate changed since the version was made: it is gone, nothing was accepted.
--   NOT_READY       some places are still open: only own words can close them.
--   NO_TRIES_LEFT   own words were refused three times. Taking the version never counts as a try.
--   NOT_OPEN        there is nothing to answer (not theirs, being deleted, another round, or answered).
CREATE OR REPLACE FUNCTION cleaned_version.answer_own(p_owner_ref uuid, p_run_id uuid, p_proposal_id uuid, p_answer_id uuid, p_kind text,
  p_copy_digest text, p_cleaned_digest text, p_content jsonb, p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_kept cleaned_version.proposal%ROWTYPE;
  v_number integer;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR p_proposal_id IS NULL OR p_answer_id IS NULL OR p_kind IS NULL
    OR p_kind NOT IN ('TAKEN','OWN_WORDS','KEPT_PRIVATE') OR p_copy_digest IS NULL OR (p_cleaned_digest IS NULL) <> (p_kind = 'KEPT_PRIVATE')
    OR (p_content IS NOT NULL) <> (p_kind = 'OWN_WORDS') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='CLEANED_VERSION_INVALID';
  END IF;
  IF NOT identity.request_owner_matches(p_owner_ref) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='REQUEST_OWNER_MISMATCH'; END IF;
  PERFORM cleaned_version.lock_debate(p_run_id);
  SELECT * INTO v_kept FROM cleaned_version.proposal AS kept WHERE kept.proposal_id = p_proposal_id AND kept.run_id = p_run_id
    AND kept.owner_ref = p_owner_ref FOR UPDATE;
  IF NOT FOUND OR NOT identity.page_memory_run_owned(p_owner_ref, p_run_id) OR NOT core.run_private_content_is_live(p_run_id)
    OR core.publish_request_debate_leaving(p_run_id) THEN RETURN 'NOT_OPEN'; END IF;
  IF EXISTS (SELECT 1 FROM cleaned_version.answer AS said WHERE said.answer_id = p_answer_id AND said.proposal_id = p_proposal_id AND said.kind = p_kind) THEN
    RETURN 'ALREADY';
  END IF;
  IF v_kept.state = 'OUT_OF_DATE' THEN RETURN 'OUT_OF_DATE'; END IF;
  -- The person may change their mind and keep the debate private until it is public.
  IF v_kept.state <> 'OFFERED' AND NOT (p_kind = 'KEPT_PRIVATE' AND v_kept.state IN ('WORDS_CHECKING','ACCEPTED')) THEN RETURN 'NOT_OPEN'; END IF;
  IF v_kept.copy_digest <> p_copy_digest OR v_kept.debate_stand <> cleaned_version.stand_of(p_run_id) THEN
    PERFORM cleaned_version.drop_texts(p_proposal_id);
    RETURN 'OUT_OF_DATE';
  END IF;
  IF p_kind = 'TAKEN' AND v_kept.outcome <> 'READY' THEN RETURN 'NOT_READY'; END IF;
  IF p_kind = 'OWN_WORDS' AND (SELECT pg_catalog.count(*) FROM cleaned_version.answer AS tried
      WHERE tried.proposal_id = p_proposal_id AND tried.words_result = 'REFUSED') >= 3 THEN RETURN 'NO_TRIES_LEFT'; END IF;
  SELECT COALESCE(pg_catalog.max(said.answer_no), 0) + 1 INTO v_number FROM cleaned_version.answer AS said WHERE said.proposal_id = p_proposal_id;
  INSERT INTO cleaned_version.answer (answer_id, proposal_id, run_id, answer_no, kind, cleaned_digest, content_ciphertext, content_attestation)
  VALUES (p_answer_id, p_proposal_id, p_run_id, v_number, p_kind, p_cleaned_digest, p_content, p_attestation);
  UPDATE cleaned_version.proposal AS kept SET state = CASE p_kind WHEN 'TAKEN' THEN 'ACCEPTED' WHEN 'OWN_WORDS' THEN 'WORDS_CHECKING' ELSE 'KEPT_PRIVATE' END,
    state_since = clock_timestamp(), accepted_digest = CASE WHEN p_kind = 'TAKEN' THEN p_cleaned_digest END
    WHERE kept.proposal_id = p_proposal_id;
  RETURN 'RECORDED';
END
$$;

-- 6. The public page, the export and the erasure ---------------------------------------------------------------------------------
-- The mark of a page that is public now, still sealed under the page's key; null for every other.
CREATE OR REPLACE FUNCTION cleaned_version.read_public_mark(p_publication_ref uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT mark.content_ciphertext FROM cleaned_version.public_mark AS mark
  WHERE mark.publication_ref = p_publication_ref AND core.current_publication_of_run(mark.run_id) = p_publication_ref
$$;

-- Every proposal and answer of the account, oldest first, for the account of an export the calling worker holds the live lease of (0128's
-- gate): when, how far, the codes, and the sealed texts, which the export opens under each debate's own key. Never a digest, a count or a
-- charge. The AIs' answers kept while a version is prepared stay out: they are the site's working notes and go within the same round.
CREATE OR REPLACE FUNCTION cleaned_version.read_data_export(p_export_id uuid, p_worker uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_user uuid;
  v_owner_ref uuid;
BEGIN
  v_user := identity.data_export_lease_user(p_export_id, p_worker);
  SELECT account.owner_ref INTO v_owner_ref FROM identity."user" AS account WHERE account.user_id = v_user;
  RETURN pg_catalog.jsonb_build_object(
    'proposals', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('proposal_id', kept.proposal_id, 'run_id', kept.run_id,
        'round', kept.round, 'opened_at', kept.opened_at, 'state', kept.state, 'state_since', kept.state_since, 'outcome', kept.outcome,
        'refused', kept.refused, 'publication_ref', kept.publication_ref, 'content', kept.content_ciphertext) ORDER BY kept.opened_at, kept.proposal_id)
      FROM cleaned_version.proposal AS kept WHERE kept.owner_ref = v_owner_ref), '[]'::jsonb),
    'answers', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('answer_id', said.answer_id, 'proposal_id', said.proposal_id,
        'run_id', said.run_id, 'answered_at', said.answered_at, 'kind', said.kind, 'words_result', said.words_result, 'words_refused', said.words_refused,
        'words_checked_at', said.words_checked_at, 'content', said.content_ciphertext) ORDER BY said.answered_at, said.answer_id)
      FROM cleaned_version.answer AS said JOIN cleaned_version.proposal AS kept ON kept.proposal_id = said.proposal_id
      WHERE kept.owner_ref = v_owner_ref), '[]'::jsonb));
END
$$;

-- An erased debate's proposals with everything under them, in the erasure's own transaction (packages/db erasure-page-memory.ts), and the
-- mark of a page that is no longer public; a public page that stays when its account goes keeps its mark, which names nobody. Refuses
-- 55000 PUBLIC_DEBATE_NOT_ERASED without the tombstone, deleting nothing. How many proposals and marks went.
CREATE OR REPLACE FUNCTION erasure_cleaned_version.forget_erased_debate(p_run_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_rows integer;
  v_marks integer;
BEGIN
  IF p_run_id IS NULL OR NOT EXISTS (SELECT 1 FROM serve.private_run_erasure_tombstone AS tombstone WHERE tombstone.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_DEBATE_NOT_ERASED';
  END IF;
  PERFORM cleaned_version.lock_debate(p_run_id);
  DELETE FROM cleaned_version.proposal AS gone WHERE gone.run_id = p_run_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  DELETE FROM cleaned_version.public_mark AS mark WHERE mark.run_id = p_run_id
    AND mark.publication_ref IS DISTINCT FROM core.current_publication_of_run(p_run_id);
  GET DIAGNOSTICS v_marks = ROW_COUNT;
  RETURN v_rows + v_marks;
END
$$;

-- 7. One owner, then the grants -----------------------------------------------------------------------------------------------
-- The tables and the functions take 0115's export owner, as 0237's and 0256's do; the two schemas stay the migration executor's, and that
-- owner may use them. The step refuses to apply where that owner could not read or call what its functions read and call.
-- n1: reviewed gives only the two new schemas' four tables and thirty-two functions 0115's export owner and checks what that owner may read and call; touches no earlier object
DO $cleaned_version_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA cleaned_version, erasure_cleaned_version TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY['cleaned_version.proposal', 'cleaned_version.part_answer', 'cleaned_version.answer', 'cleaned_version.public_mark'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['cleaned_version.refused_codes(jsonb)', 'cleaned_version.enforce_content()', 'cleaned_version.guard_proposal()',
    'cleaned_version.guard_answer()', 'cleaned_version.guard_written_once()', 'cleaned_version.lock_debate(uuid)', 'cleaned_version.stand_of(uuid)',
    'cleaned_version.drop_texts(uuid)', 'cleaned_version.read_stand(uuid)',
    'cleaned_version.read_due(integer)', 'cleaned_version.take_try(uuid,integer)', 'cleaned_version.hold_try(uuid,uuid,integer)', 'cleaned_version.end_try(uuid,uuid,integer)',
    'cleaned_version.begin(uuid,uuid,text,integer,text,text,jsonb,boolean,text,text)', 'cleaned_version.hold_proposal(uuid)',
    'cleaned_version.record_part_answer(uuid,text,integer,bigint,jsonb,bytea)', 'cleaned_version.note_unanswered(uuid,integer,integer,bigint)',
    'cleaned_version.finish(uuid,text,jsonb,bytea)', 'cleaned_version.read_current(uuid)',
    'cleaned_version.record_words_result(uuid,uuid,jsonb,integer,integer,bigint)', 'cleaned_version.mark_out_of_date(uuid,text)',
    'cleaned_version.may_publish(uuid,text,text)', 'cleaned_version.mark_published(uuid,uuid,text,text,jsonb)', 'cleaned_version.settle(uuid,integer)',
    'cleaned_version.read_list_marks(uuid[])', 'cleaned_version.read_debate_marks(uuid[],uuid[])', 'cleaned_version.read_own(uuid,uuid)',
    'cleaned_version.read_own_list(uuid,uuid[])', 'cleaned_version.answer_own(uuid,uuid,uuid,uuid,text,text,text,jsonb,bytea)', 'cleaned_version.read_public_mark(uuid)',
    'cleaned_version.read_data_export(uuid,uuid)', 'erasure_cleaned_version.forget_erased_debate(uuid)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity."user"', 'identity.publish_request', 'identity.path_rewrite', 'identity.path_update', 'identity.main_answer_update', 'identity.public_review_event',
    'serve.publication_snapshot', 'serve.answer', 'serve.answer_story', 'serve.private_run_erasure_tombstone', 'core.run_content_attestation_secret'] LOOP
    IF NOT pg_catalog.has_table_privilege(v_owner, v_name, 'SELECT') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CLEANED_VERSION_OWNER_UNABLE ' || v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['identity.request_owner_matches(uuid)', 'identity.page_memory_run_owned(uuid,uuid)', 'identity.web_evidence_run_owner(uuid)',
    'identity.run_is_dig(uuid)', 'identity.data_export_lease_user(uuid,uuid)', 'core.current_publication_of_run(uuid)',
    'core.run_uses_content_encryption(uuid)', 'core.run_private_content_is_live(uuid)', 'core.publish_request_debate_leaving(uuid)', 'core.is_content_envelope(jsonb)',
    'core.content_envelope_attestation_bytes(uuid,text,text,text,jsonb)'] LOOP
    IF NOT pg_catalog.has_function_privilege(v_owner, v_name, 'EXECUTE') THEN
      RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='CLEANED_VERSION_OWNER_UNABLE ' || v_name;
    END IF;
  END LOOP;
END
$cleaned_version_owner$;

-- No login reads or writes a table: every access goes through the functions above.
REVOKE ALL ON cleaned_version.proposal, cleaned_version.part_answer, cleaned_version.answer, cleaned_version.public_mark
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION cleaned_version.refused_codes(jsonb), cleaned_version.enforce_content(), cleaned_version.guard_proposal(),
  cleaned_version.guard_answer(), cleaned_version.guard_written_once(), cleaned_version.lock_debate(uuid), cleaned_version.stand_of(uuid),
  cleaned_version.drop_texts(uuid), cleaned_version.read_stand(uuid),
  cleaned_version.read_due(integer), cleaned_version.take_try(uuid,integer), cleaned_version.hold_try(uuid,uuid,integer), cleaned_version.end_try(uuid,uuid,integer),
  cleaned_version.begin(uuid,uuid,text,integer,text,text,jsonb,boolean,text,text), cleaned_version.hold_proposal(uuid),
  cleaned_version.record_part_answer(uuid,text,integer,bigint,jsonb,bytea), cleaned_version.note_unanswered(uuid,integer,integer,bigint),
  cleaned_version.finish(uuid,text,jsonb,bytea), cleaned_version.read_current(uuid),
  cleaned_version.record_words_result(uuid,uuid,jsonb,integer,integer,bigint), cleaned_version.mark_out_of_date(uuid,text),
  cleaned_version.may_publish(uuid,text,text), cleaned_version.mark_published(uuid,uuid,text,text,jsonb), cleaned_version.settle(uuid,integer),
  cleaned_version.read_list_marks(uuid[]), cleaned_version.read_debate_marks(uuid[],uuid[]), cleaned_version.read_own(uuid,uuid),
  cleaned_version.read_own_list(uuid,uuid[]), cleaned_version.answer_own(uuid,uuid,uuid,uuid,text,text,text,jsonb,bytea), cleaned_version.read_public_mark(uuid),
  cleaned_version.read_data_export(uuid,uuid), erasure_cleaned_version.forget_erased_debate(uuid)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
-- The site's own work and the live marks, on the API's system login outside any request.
GRANT EXECUTE ON FUNCTION cleaned_version.read_stand(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.read_due(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.take_try(uuid,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.hold_try(uuid,uuid,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.end_try(uuid,uuid,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.begin(uuid,uuid,text,integer,text,text,jsonb,boolean,text,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.record_part_answer(uuid,text,integer,bigint,jsonb,bytea) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.note_unanswered(uuid,integer,integer,bigint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.finish(uuid,text,jsonb,bytea) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.read_current(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.record_words_result(uuid,uuid,jsonb,integer,integer,bigint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.mark_out_of_date(uuid,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.may_publish(uuid,text,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.mark_published(uuid,uuid,text,text,jsonb) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.settle(uuid,integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.read_list_marks(uuid[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION cleaned_version.read_debate_marks(uuid[],uuid[]) TO debateai_rls_all_accounts;
-- The owner's page and answer, on the API's request login inside the owner's own request.
GRANT EXECUTE ON FUNCTION cleaned_version.read_own(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION cleaned_version.read_own_list(uuid,uuid[]) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION cleaned_version.answer_own(uuid,uuid,uuid,uuid,text,text,text,jsonb,bytea) TO debateai_billing_runtime;
-- A public page's mark, the account's export behind 0128's lease gate, and the erasure of one debate.
GRANT EXECUTE ON FUNCTION cleaned_version.read_public_mark(uuid) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION cleaned_version.read_data_export(uuid,uuid) TO debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION erasure_cleaned_version.forget_erased_debate(uuid) TO debateai_erasure_runtime;

-- 8. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed ------------------------------------------------------------
DO $cleaned_version_contract$
DECLARE
  v_owner oid;
  v_table text;
  v_function record;
  v_role text;
  v_roles text[] := ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
    'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'];
BEGIN
  SELECT p.proowner INTO v_owner FROM pg_catalog.pg_proc AS p
  WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;
  FOREACH v_table IN ARRAY ARRAY['cleaned_version.proposal', 'cleaned_version.part_answer', 'cleaned_version.answer', 'cleaned_version.public_mark'] LOOP
    IF pg_catalog.to_regclass(v_table) IS NULL
      OR (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_table)) IS DISTINCT FROM v_owner
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_table) AND t.tgname = 'reject_truncate'
        AND NOT t.tgisinternal)
      OR (v_table <> 'cleaned_version.public_mark' AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t
        WHERE t.tgrelid = pg_catalog.to_regclass(v_table) AND t.tgname = 'aaa_enforce_content' AND t.tgenabled = 'O')) THEN
      RAISE EXCEPTION 'CLEANED_VERSION_CONTRACT table %', v_table;
    END IF;
    FOREACH v_role IN ARRAY v_roles LOOP
      IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'CLEANED_VERSION_CONTRACT table privilege % %', v_role, v_table;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'cleaned_version.proposal'::regclass AND k.contype = 'f'
      AND k.confrelid = 'identity."user"'::regclass AND k.confdeltype = 'c')
    OR (SELECT pg_catalog.count(*) FROM pg_catalog.pg_constraint AS k WHERE k.contype = 'f' AND k.confrelid = 'cleaned_version.proposal'::regclass
      AND k.confdeltype = 'c') <> 2 THEN
    RAISE EXCEPTION 'CLEANED_VERSION_CONTRACT cascade';
  END IF;
  -- Each function with the one role that may call it, and the roles that are members of it; '' for those only the other functions call.
  FOR v_function IN SELECT * FROM (VALUES
    ('cleaned_version.read_stand(uuid)', 'debateai_rls_all_accounts'),
    ('cleaned_version.read_due(integer)', 'debateai_rls_all_accounts'),
    ('cleaned_version.take_try(uuid,integer)', 'debateai_rls_all_accounts'),
    ('cleaned_version.hold_try(uuid,uuid,integer)', 'debateai_rls_all_accounts'),
    ('cleaned_version.end_try(uuid,uuid,integer)', 'debateai_rls_all_accounts'),
    ('cleaned_version.begin(uuid,uuid,text,integer,text,text,jsonb,boolean,text,text)', 'debateai_rls_all_accounts'),
    ('cleaned_version.record_part_answer(uuid,text,integer,bigint,jsonb,bytea)', 'debateai_rls_all_accounts'),
    ('cleaned_version.note_unanswered(uuid,integer,integer,bigint)', 'debateai_rls_all_accounts'),
    ('cleaned_version.finish(uuid,text,jsonb,bytea)', 'debateai_rls_all_accounts'),
    ('cleaned_version.read_current(uuid)', 'debateai_rls_all_accounts'),
    ('cleaned_version.record_words_result(uuid,uuid,jsonb,integer,integer,bigint)', 'debateai_rls_all_accounts'),
    ('cleaned_version.mark_out_of_date(uuid,text)', 'debateai_rls_all_accounts'),
    ('cleaned_version.may_publish(uuid,text,text)', 'debateai_rls_all_accounts'),
    ('cleaned_version.mark_published(uuid,uuid,text,text,jsonb)', 'debateai_rls_all_accounts'),
    ('cleaned_version.settle(uuid,integer)', 'debateai_rls_all_accounts'),
    ('cleaned_version.read_list_marks(uuid[])', 'debateai_rls_all_accounts'),
    ('cleaned_version.read_debate_marks(uuid[],uuid[])', 'debateai_rls_all_accounts'),
    ('cleaned_version.read_own(uuid,uuid)', 'debateai_billing_runtime'),
    ('cleaned_version.read_own_list(uuid,uuid[])', 'debateai_billing_runtime'),
    ('cleaned_version.answer_own(uuid,uuid,uuid,uuid,text,text,text,jsonb,bytea)', 'debateai_billing_runtime'),
    ('cleaned_version.read_public_mark(uuid)', 'debateai_runtime'),
    ('cleaned_version.read_data_export(uuid,uuid)', 'debateai_data_export_worker'),
    ('erasure_cleaned_version.forget_erased_debate(uuid)', 'debateai_erasure_runtime'),
    ('cleaned_version.refused_codes(jsonb)', ''),
    ('cleaned_version.enforce_content()', ''),
    ('cleaned_version.guard_proposal()', ''),
    ('cleaned_version.guard_answer()', ''),
    ('cleaned_version.guard_written_once()', ''),
    ('cleaned_version.lock_debate(uuid)', ''),
    ('cleaned_version.stand_of(uuid)', ''),
    ('cleaned_version.drop_texts(uuid)', ''),
    ('cleaned_version.hold_proposal(uuid)', '')) AS each(name, caller) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_function.name)
        AND p.prosecdef AND 'search_path=pg_catalog' = ANY (p.proconfig) AND p.proowner = v_owner) THEN
      RAISE EXCEPTION 'CLEANED_VERSION_CONTRACT definers %', v_function.name;
    END IF;
    FOREACH v_role IN ARRAY v_roles LOOP
      IF pg_catalog.has_function_privilege(v_role, v_function.name, 'EXECUTE') IS DISTINCT FROM
        (v_function.caller <> '' AND pg_catalog.pg_has_role(v_role, COALESCE(NULLIF(v_function.caller, ''), v_role)::name, 'USAGE')) THEN
        RAISE EXCEPTION 'CLEANED_VERSION_CONTRACT privileges % %', v_role, v_function.name;
      END IF;
    END LOOP;
  END LOOP;
END
$cleaned_version_contract$;
