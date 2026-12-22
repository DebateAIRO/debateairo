-- 0275 · What is kept beside a debate's answer (migrations/lineage/README.md "The result a debate hands over (0275)"; intent first, part 3a;
-- stage 1 "one answer").
--
-- Plain words. When the person asked for a thing (a recipe, a plan, a letter), the debate does not only judge: at its end one AI writes the
-- thing itself, and that is the answer. The answer's plain text stays where answers always were. Its structure (the end game) and the
-- notebook it was written from are kept here, beside it, one pair for each version of the answer. The release before reads 0160's answer so
-- far and 0136's report strictly, and one member it does not know makes it refuse the whole debate or the whole report: so everything it
-- must never meet in the rows it reads is kept here too, each in its own row.
--   §1 core.path_result_part: one row per part, sealed under the debate's own run key like 0160's gap round and bound to the part's name, so
--      erasing the debate is shredding that key; what stays readable is the run id, the part's name and a time only. Once per part, never
--      changed. The parts:
--        "endgame:first", "endgame:<update id>"     the end game of the first answer, or of the version that update wrote;
--        "notebook:first", "notebook:<update id>"   the notebook that version was written from;
--        "settled:b1".."settled:b8"                 what that path settles;
--        "report:<report id>"                       what a report's answer was told of.
--   §2 its two content guards (0160's model): the plaintext guard and the attestation guard.
--   §3 its writer and its reader (one kind of part at a time), and two reads that open nothing: how often this copy of the debate began
--      again (the writing and its checks are asked anew each time) and whether it can begin again after this one, and whether a debate has
--      an end game at all.
--   §4 the grants: only the runtime calls the four; no role reads the table.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: one new table and six new functions; the release before reads and writes none of them, and no
--                   earlier object is changed (0040's erasure barrier and liveness, 0056's truncate guard and 0000's guards are called, not
--                   redefined).
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no request role can SELECT this table.
--
-- THE RULE 0063 WROTE DOWN, obeyed here: never CREATE OR REPLACE a function another migration defines. Replay-safe in the repository's form,
-- as 0160.

-- 1. The parts ----------------------------------------------------------------------------------------------------------------------
-- What a path settles is written in the same statement as its 0160 answer so far, and keeps the gap round's bound (262144 bytes, sealed).
-- The other three hold whole texts and are never cut, so their bound is four times that: a guard against a runaway. A part past it is
-- refused by the table; the end game's writers measure first and say so by name.
CREATE TABLE IF NOT EXISTS core.path_result_part (
  run_id uuid NOT NULL REFERENCES core.run(run_id),
  part text NOT NULL CONSTRAINT path_result_part_name_check
    CHECK (part ~ '^(settled:b[1-8]|report:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|endgame:(first|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|notebook:(first|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))$'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  content_ciphertext jsonb NOT NULL CONSTRAINT path_result_part_content_size CHECK (octet_length(content_ciphertext::text) <= CASE WHEN part LIKE 'settled:%' THEN 262144 ELSE 1048576 END),
  content_attestation bytea NOT NULL,
  PRIMARY KEY (run_id, part)
);
SELECT core.install_truncate_guard('core.path_result_part');

-- 2. The content guards (0160's two guards per sealed table, this file's own) -------------------------------------------------------
-- The plaintext guard: the table holds sealed words only, so a debate without content encryption keeps none, and the envelope must be one.
CREATE OR REPLACE FUNCTION core.enforce_content_ciphertext_path_result_part()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  IF NOT COALESCE(core.run_uses_content_encryption(NEW.run_id), false) THEN
    RAISE EXCEPTION 'CONTENT_ENCRYPTION_REQUIRED: core.path_result_part' USING ERRCODE = '22023';
  END IF;
  IF NOT core.is_content_envelope(NEW.content_ciphertext) THEN
    RAISE EXCEPTION 'CONTENT_PLAINTEXT_WRITE_FORBIDDEN: core.path_result_part' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

-- The attestation guard, keyed on the part (0160's answer so far's guard, keyed on its path): the envelope must be the one the run's
-- attestation secret signed for THIS part of THIS debate, so it cannot be copied onto another part, another table or another debate.
CREATE OR REPLACE FUNCTION core.enforce_content_attestation_v2_path_result_part()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  target_encrypted boolean;
  attestation_secret bytea;
  expected_attestation bytea;
BEGIN
  IF NEW.run_id IS NULL OR NEW.part IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CONTENT_ATTESTATION_SCOPE_UNRESOLVED';
  END IF;
  SELECT COALESCE(run.content_encryption_version = 1, false) INTO target_encrypted
  FROM core.run AS run WHERE run.run_id = NEW.run_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '23503', MESSAGE = 'CONTENT_ATTESTATION_RUN_UNRESOLVED';
  END IF;
  IF NOT target_encrypted THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CONTENT_ENCRYPTION_REQUIRED';
  END IF;
  IF NOT core.is_content_envelope(NEW.content_ciphertext)
    OR NEW.content_attestation IS NULL
    OR octet_length(NEW.content_attestation) <> 32 THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CONTENT_ATTESTATION_REQUIRED';
  END IF;
  SELECT secret.secret INTO attestation_secret
  FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = NEW.run_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'CONTENT_ATTESTATION_SECRET_UNRESOLVED';
  END IF;
  expected_attestation := audit_crypto_internal.hmac(
    core.content_envelope_attestation_bytes(
      NEW.run_id, TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME, NEW.part,
      'content_ciphertext', NEW.content_ciphertext
    ), attestation_secret, 'sha256'
  );
  IF NOT audit_crypto_internal.digest(NEW.content_attestation, 'sha256')
      = audit_crypto_internal.digest(expected_attestation, 'sha256') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'CONTENT_ATTESTATION_INVALID';
  END IF;
  NEW.content_attestation := expected_attestation;
  RETURN NEW;
END;
$$;

-- The trigger NAMES are 0117's: the `aaa_` prefix orders the attestation guard before the plaintext guard, and both before 0040's erasure
-- barrier (BEFORE triggers fire in name order). No earlier migration names this table, so these triggers are ours alone.
DROP TRIGGER IF EXISTS aaa_enforce_content_attestation_v2 ON core.path_result_part;
CREATE TRIGGER aaa_enforce_content_attestation_v2 BEFORE INSERT ON core.path_result_part
FOR EACH ROW EXECUTE FUNCTION core.enforce_content_attestation_v2_path_result_part();
DROP TRIGGER IF EXISTS enforce_content_ciphertext ON core.path_result_part;
CREATE TRIGGER enforce_content_ciphertext BEFORE INSERT ON core.path_result_part
FOR EACH ROW EXECUTE FUNCTION core.enforce_content_ciphertext_path_result_part();
-- 0040's erasure barrier: its generic branch resolves run_id from the row, so the function is used unchanged.
DROP TRIGGER IF EXISTS enforce_erasure_barrier ON core.path_result_part;
CREATE TRIGGER enforce_erasure_barrier BEFORE INSERT ON core.path_result_part
FOR EACH ROW EXECUTE FUNCTION core.enforce_erasure_barrier();
-- Append-only: nothing updates or deletes a row.
DROP TRIGGER IF EXISTS reject_mutation ON core.path_result_part;
CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON core.path_result_part
FOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();

-- 3. The writer and the readers ------------------------------------------------------------------------------------------------------
-- A debate is erased (for the writer and the parts' reader) when it is sealed and its private content is no longer live (0040): the writer
-- answers RUN_ERASED and the reader NULL.

-- A part, once: RECORDED, ALREADY (the first stays), RUN_ERASED. Refusal 22023 PATH_RESULTS_INVALID before any read.
CREATE OR REPLACE FUNCTION core.record_path_result_part(p_run_id uuid, p_part text, p_content jsonb, p_attestation bytea)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_run_id IS NULL OR p_part IS NULL
    OR p_part !~ '^(settled:b[1-8]|report:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|endgame:(first|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})|notebook:(first|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))$'
    OR p_content IS NULL OR p_attestation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_RESULTS_INVALID';
  END IF;
  IF COALESCE(core.run_uses_content_encryption(p_run_id), false) AND NOT core.run_private_content_is_live(p_run_id) THEN
    RETURN 'RUN_ERASED';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:path-result-part:' || p_run_id::text || ':' || p_part, 0));
  IF EXISTS (SELECT 1 FROM core.path_result_part AS part WHERE part.run_id = p_run_id AND part.part = p_part) THEN RETURN 'ALREADY'; END IF;
  INSERT INTO core.path_result_part (run_id, part, content_ciphertext, content_attestation)
  VALUES (p_run_id, p_part, p_content, p_attestation)
  ON CONFLICT (run_id, part) DO NOTHING;
  IF FOUND THEN RETURN 'RECORDED'; END IF;
  RETURN 'ALREADY';
END;
$$;

-- The debate's parts of one kind ("settled", "report", "endgame" or "notebook"): [{part, content}]; [] when none; NULL when erased. The
-- caller opens each envelope. Another kind, or none, is refused before any read (22023 PATH_RESULTS_INVALID).
CREATE OR REPLACE FUNCTION core.read_path_result_parts(p_run_id uuid, p_kind text) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('settled', 'report', 'endgame', 'notebook') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_RESULTS_INVALID';
  END IF;
  IF COALESCE(core.run_uses_content_encryption(p_run_id), false) AND NOT core.run_private_content_is_live(p_run_id) THEN RETURN NULL; END IF;
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('part', part.part, 'content', part.content_ciphertext)
      ORDER BY part.part)
    FROM core.path_result_part AS part WHERE part.run_id = p_run_id AND pg_catalog.starts_with(part.part, p_kind || ':')), '[]'::jsonb);
END;
$$;

-- How often this copy of the debate began again: the retries and the re-openings (0165) of its newest task, 0 when it has none (`turn`); and
-- what the rule of Continue reads, for whether it can begin again once more: whether its one automatic retry is used (`retried`), and
-- 0168's facts as Continue itself reads them, asked with the debate's latest owner: whether Continue re-opened it (`reopened`) and how many
-- of its continues failed (`failed_continues`, null when it has no owner). Numbers and flags only.
CREATE OR REPLACE FUNCTION core.read_end_game_turn(p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
DECLARE
  v_item uuid;
  v_retries bigint;
  v_owner uuid;
  v_continue jsonb;
BEGIN
  SELECT item.work_item_id INTO v_item FROM core.work_item AS item WHERE item.run_id = p_run_id
  ORDER BY item.created_at_seq DESC LIMIT 1;
  SELECT count(*) INTO v_retries FROM core.work_item_retry AS retry WHERE retry.work_item_id = v_item;
  SELECT event.owner_ref INTO v_owner FROM core.run_ownership_event AS event WHERE event.run_id = p_run_id ORDER BY event.at_seq DESC LIMIT 1;
  v_continue := core.read_run_continue(v_owner, p_run_id);
  RETURN pg_catalog.jsonb_build_object(
    'turn', v_retries + (SELECT count(*) FROM core.work_item_reopen AS reopen WHERE reopen.work_item_id = v_item),
    'retried', v_retries > 0,
    'reopened', COALESCE((v_continue->>'reopened')::boolean, false),
    'failed_continues', (v_continue->>'failed_continues')::integer);
END;
$$;

-- Whether the debate has an end game: the mark that its answer is a thing the person asked for. It reads the parts' names and nothing
-- else, and, unlike the parts' reader, it answers for an erased debate too, whose names stay when nothing opens any more.
CREATE OR REPLACE FUNCTION core.run_has_end_game(p_run_id uuid) RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM core.path_result_part AS part
    WHERE part.run_id = p_run_id AND pg_catalog.starts_with(part.part, 'endgame:'));
END;
$$;

-- 4. The grants ---------------------------------------------------------------------------------------------------------------------
-- As 0160's gap round's stand (0171 left them as they were): the table and the functions keep the migrator, no role reads the table, every
-- function leaves PUBLIC first (a new core function PUBLIC could run would change the content-provision login's core function count, which
-- the API checks at boot), and only the runtime runs the writer and the three readers. The two guards are run by their triggers inside the definer.
REVOKE ALL ON core.path_result_part FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.enforce_content_ciphertext_path_result_part() FROM PUBLIC;
REVOKE ALL ON FUNCTION core.enforce_content_attestation_v2_path_result_part() FROM PUBLIC;
REVOKE ALL ON FUNCTION core.record_path_result_part(uuid,text,jsonb,bytea) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.read_path_result_parts(uuid,text) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.read_end_game_turn(uuid) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
REVOKE ALL ON FUNCTION core.run_has_end_game(uuid) FROM PUBLIC,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker;
GRANT EXECUTE ON FUNCTION core.record_path_result_part(uuid,text,jsonb,bytea) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION core.read_path_result_parts(uuid,text) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION core.read_end_game_turn(uuid) TO debateai_runtime;
GRANT EXECUTE ON FUNCTION core.run_has_end_game(uuid) TO debateai_runtime;

-- 5. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------------
DO $path_result_contract$
DECLARE
  v_table text;
  v_role text;
  v_name text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['core.path_result_part'] LOOP
    IF pg_catalog.to_regclass(v_table) IS NULL
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_table)
        AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_table)
        AND t.tgname = 'reject_mutation' AND NOT t.tgisinternal AND t.tgenabled = 'O')
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_table)
        AND t.tgname = 'enforce_erasure_barrier' AND NOT t.tgisinternal AND t.tgenabled = 'O'
        AND t.tgfoid = 'core.enforce_erasure_barrier()'::regprocedure)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_table)
        AND t.tgname = 'aaa_enforce_content_attestation_v2' AND NOT t.tgisinternal AND t.tgenabled = 'O'
        AND t.tgfoid = pg_catalog.to_regprocedure('core.enforce_content_attestation_v2_' || pg_catalog.split_part(v_table, '.', 2) || '()'))
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_table)
        AND t.tgname = 'enforce_content_ciphertext' AND NOT t.tgisinternal AND t.tgenabled = 'O'
        AND t.tgfoid = pg_catalog.to_regprocedure('core.enforce_content_ciphertext_' || pg_catalog.split_part(v_table, '.', 2) || '()')) THEN
      RAISE EXCEPTION 'PATH_RESULT_0275_CONTRACT table %', v_table;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_content_provision'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_table, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'PATH_RESULT_0275_CONTRACT table privilege % %', v_table, v_role;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.enforce_content_ciphertext_path_result_part()', 'core.enforce_content_attestation_v2_path_result_part()'] LOOP
    IF pg_catalog.has_function_privilege('debateai_runtime', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_content_provision', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'PATH_RESULT_0275_CONTRACT guard %', v_name;
    END IF;
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.record_path_result_part(uuid,text,jsonb,bytea)', 'core.read_path_result_parts(uuid,text)',
    'core.read_end_game_turn(uuid)', 'core.run_has_end_game(uuid)'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[])
      OR NOT pg_catalog.has_function_privilege('debateai_runtime', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_content_provision', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_erasure_runtime', v_name, 'EXECUTE')
      OR pg_catalog.has_function_privilege('debateai_data_export_worker', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION 'PATH_RESULT_0275_CONTRACT %', v_name;
    END IF;
  END LOOP;
END
$path_result_contract$;
