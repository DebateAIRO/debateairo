-- 0254 · A failure says what and where (migrations/lineage/README.md "A failure says what and where (0254)").
--
-- Plain words. When a debate or a dig failed on our side, the first failure, before its one automatic retry, left one journal line
-- with two ids, and the second left a work item reason that named a code from a fixed list or "unrecognized". Nothing recorded the
-- step, the call or the place in our program, and a prompt our own check refused before it was sent existed nowhere. From this step:
--   core.run_failure              one row per failure of a run's work, appended in the transaction that parks the work item for its
--                                 retry or records it FAILED (every writer of FAILED: the task's catch, a set-aside, a step's tries
--                                 used up, a setup that did not finish, the team gate), never changed and kept 12 months: the run, the work item, a running number, when, what
--                                 happened next (PARKED, FAILED, or NOT_RECORDED when neither took), the error's code, the step the run
--                                 was in and its path, the call-site key it was on, the place in our program (at most eight frames of
--                                 `file:line function`, 2 KiB) and the id of the refused prompt kept for it. Ids, codes, keys and
--                                 positions only: nothing a person, a page or an AI wrote. A row names its refused prompt by that prompt's
--                                 own id, which no wipe or later number reuses.
--   core.record_run_failure       the writer of a failure's row (the cross-account marker): the runner's, and the API's system
--                                 login's for a setup failure, whose FAILED the API writes on its request login.
--   core.read_run_failures        the failures of the last days by run, each run with its refused prompts' numbers and codes: what a
--                                 later Team page list reads behind its own door. No login may call it yet.
--   identity.refused_prompt       a prompt our own check refused before it was sent (the frame's door, the sent form, a page reference
--                                 that cannot be placed, the call's input line), as it was built, sealed under the debate's own key
--                                 (carrier identity.refused_prompt, bound to its prompt_id) with its refusal code and call-site key. The
--                                 first five of a run hold the prompt; later ones, up to 200, hold the code and the key only; past 200
--                                 nothing is written, so a loop cannot fill the store. It can hold page texts, so it is no record of the
--                                 AI calls (ledger.call_prompt keeps none) and follows a debate's page texts: the passage sweep takes it
--                                 when nothing runs on the debate and no failure of it in the last 30 days holds its texts
--                                 (identity.debate_nothing_runs_after_hold, 0253's reading of 0139's rule), and the debate's deletion
--                                 takes it at once: its run's attestation secret, which every deletion of a debate
--                                 removes when it marks the run (0040's account erasure, 0110, 0123's Delete, 0126's check, 0178, 0247's
--                                 digs, and 0248 through 0247), is its foreign key's parent ON DELETE CASCADE. It is not in the person's
--                                 data export, as no prompt is (third parties' passages, kept only while the debate runs, as 0139 leaves
--                                 out the saved replies).
--   identity.read_refused_prompt_room  the runner's question first (the cross-account marker): PROMPT (fewer than five kept), COUNT (only
--                                 the code and the key would be kept), FULL or NOT_LIVE, so nothing is sealed or sent that would be
--                                 thrown away.
--   identity.record_refused_prompt the runner's writer (the cross-account marker): STORED, COUNTED (past five, or handed no prompt), FULL,
--                                 NOT_LIVE.
--   identity.read_debates_holding_refused_prompts, identity.wipe_refused_prompts
--                                 the passage sweep's: the debates holding refused prompts on which nothing runs and no failure of the
--                                 last 30 days holds the texts, or that are no live private debate any more, then each one's prompts,
--                                 one run per call.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          additive only: two new tables, two triggers' functions and six new functions, which the release before never reads,
--                   writes or calls. No earlier table, function, CHECK or grant changes: 0132's identity.enforce_web_evidence_content and
--                   0253's identity.debate_nothing_runs_after_hold and 0132's identity.web_evidence_run_owner are called, not changed; the foreign
--                   keys to core.run and core.run_content_attestation_secret add only the database's own internal triggers.
--                   core.work_item.terminal_reason keeps its column and its one CHECK: it takes any code, and the new codes the runner
--                   writes there are read as before (apps/api/src/run-continue.ts, apps/ui/lib/v3/runFailure.ts, 0165 and 0168).
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login has any right on the new tables; they are written and read only through the
--                   definers below.
--
-- Replay-safe in the repository's form: CREATE TABLE / INDEX IF NOT EXISTS, CREATE OR REPLACE FUNCTION of names no earlier migration
-- defines, DROP TRIGGER IF EXISTS before CREATE TRIGGER on its own tables, and core.install_truncate_guard (idempotent, 0056).

-- 1. The failures of a run's work ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS core.run_failure (
  run_id uuid NOT NULL REFERENCES core.run(run_id),
  failure_no integer NOT NULL CONSTRAINT run_failure_no_check CHECK (failure_no BETWEEN 1 AND 10000),
  work_item_id uuid NOT NULL,
  failed_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  outcome text NOT NULL CONSTRAINT run_failure_outcome_check CHECK (outcome IN ('PARKED','FAILED','NOT_RECORDED')),
  -- The error's code, or, for a FAILED written with no error (a set-aside, a step's tries used up, a setup that did not finish, the
  -- team gate), the reason written: a code with at most two parts after it (RUN_SET_ASIDE:BACKSTOP, RUN_SETUP_FAILED:WORK_QUEUE).
  code text NOT NULL CONSTRAINT run_failure_code_check CHECK (code ~ '^[0-9A-Z_]{1,64}(:[0-9A-Z_]{1,64}){0,2}$'),
  step text CONSTRAINT run_failure_step_check CHECK (step IS NULL OR step ~ '^[A-Z][A-Z_]{1,31}$'),
  path_ref text CONSTRAINT run_failure_path_check CHECK (path_ref IS NULL OR path_ref ~ '^[\x21\x23-\x5b\x5d-\x7e]{1,150}$'),
  call_site_key text CONSTRAINT run_failure_call_check CHECK (call_site_key IS NULL OR call_site_key ~ '^[\x21-\x7e]{1,200}$'),
  -- The place in our program: frames joined by newlines, each `file:line` or `file:line function`, printable characters only.
  place text NOT NULL DEFAULT '' CONSTRAINT run_failure_place_check CHECK (octet_length(place) <= 2048 AND place ~ '^[\x20-\x7e\n]*$'),
  -- The refused prompt kept for this failure, by its own id (identity.refused_prompt.prompt_id): a number would be reused once the sweep
  -- took the run's prompts. No foreign key: the prompt goes with the debate's page texts, the row stays.
  refused_prompt_id uuid,
  CONSTRAINT run_failure_pkey PRIMARY KEY (run_id, failure_no),
  CONSTRAINT run_failure_place_frames_check CHECK (place = '' OR pg_catalog.array_length(pg_catalog.string_to_array(place, E'\n'), 1) <= 8)
);
-- The later Team page list reads the last days' rows by when they were written.
CREATE INDEX IF NOT EXISTS run_failure_failed_at_idx ON core.run_failure (failed_at);
SELECT core.install_truncate_guard('core.run_failure');

-- Appended, never changed: no UPDATE, and no DELETE of a row younger than 12 months. Failure rows are kept 12 months, then a later
-- step's sweep deletes them; no login holds DELETE on the table, so only that sweep's definer ever asks, and only for rows that old.
CREATE OR REPLACE FUNCTION core.reject_run_failure_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.failed_at < pg_catalog.clock_timestamp() - interval '12 months' THEN RETURN OLD; END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='RUN_FAILURE_APPEND_ONLY';
END
$$;
DROP TRIGGER IF EXISTS reject_change ON core.run_failure;
CREATE TRIGGER reject_change BEFORE UPDATE OR DELETE ON core.run_failure FOR EACH ROW EXECUTE FUNCTION core.reject_run_failure_change();

-- 2. The refused prompts of a run ----------------------------------------------------------------------------------------------
-- prompt_id: the runner's own id for the row, the key the sealed prompt is bound to. The sealed value is {form, messages, built?}: the
-- packet the refusing check was handed (form BUILT, or RECORDED when it was the recorded form that names passages by reference) and,
-- for a recorded one, the packet as built. At most 8 MiB as stored.
CREATE TABLE IF NOT EXISTS identity.refused_prompt (
  prompt_id uuid PRIMARY KEY,
  run_id uuid NOT NULL,
  refusal_no smallint NOT NULL CONSTRAINT refused_prompt_no_check CHECK (refusal_no BETWEEN 1 AND 200),
  owner_ref uuid NOT NULL REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  refused_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  code text NOT NULL CONSTRAINT refused_prompt_code_check CHECK (code ~ '^[0-9A-Z_]{1,64}$'),
  call_site_key text NOT NULL CONSTRAINT refused_prompt_call_check CHECK (call_site_key ~ '^[\x21-\x7e]{1,200}$'),
  content_ciphertext jsonb CONSTRAINT refused_prompt_content_size CHECK (content_ciphertext IS NULL OR octet_length(content_ciphertext::text) <= 8388608),
  content_attestation bytea,
  CONSTRAINT refused_prompt_once UNIQUE (run_id, refusal_no),
  -- Only the first five may hold the prompt; any row may hold the code and the key only (counted).
  CONSTRAINT refused_prompt_kept_check CHECK (content_ciphertext IS NULL OR refusal_no <= 5),
  -- The debate's deletion removes its attestation secret when it marks the run, and its refused prompts with it.
  CONSTRAINT refused_prompt_secret_fk FOREIGN KEY (run_id) REFERENCES core.run_content_attestation_secret(run_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS refused_prompt_owner ON identity.refused_prompt (owner_ref);
SELECT core.install_truncate_guard('identity.refused_prompt');

-- 0132's content check, called as it is: the run uses content encryption, its private content is live, and a present envelope
-- carries the runner's attestation under the run's secret, bound to prompt_id.
DROP TRIGGER IF EXISTS aaa_enforce_web_evidence_content ON identity.refused_prompt;
CREATE TRIGGER aaa_enforce_web_evidence_content BEFORE INSERT ON identity.refused_prompt
FOR EACH ROW EXECUTE FUNCTION identity.enforce_web_evidence_content('prompt_id');

-- No UPDATE. A DELETE only of a row whose debate is gone or settled: its attestation secret removed (the deletion's cascade), its
-- account gone (the account's cascade), its private content no longer live, or nothing running on it and no failure of it in the last
-- 30 days holding its texts (0253's rule, the same as the sweep's below, so the guard lets go exactly what the sweep takes). It reads no
-- setting (0171's F4a): no login holds DELETE on the table, so only these definers and the two cascades ever ask.
CREATE OR REPLACE FUNCTION identity.guard_refused_prompt() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND (NOT EXISTS (SELECT 1 FROM core.run_content_attestation_secret AS secret WHERE secret.run_id = OLD.run_id)
    OR NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user WHERE identity_user.owner_ref = OLD.owner_ref)
    OR identity.web_evidence_run_owner(OLD.run_id) IS NULL
    OR COALESCE(identity.debate_nothing_runs_after_hold(OLD.run_id), false)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='REFUSED_PROMPT_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS guard_refused_prompt ON identity.refused_prompt;
CREATE TRIGGER guard_refused_prompt BEFORE UPDATE OR DELETE ON identity.refused_prompt
FOR EACH ROW EXECUTE FUNCTION identity.guard_refused_prompt();

-- 3. The writers (the cross-account marker: the runner's login, and for a setup failure's row the API's system login) ----------
-- One failure of a run's work, in the caller's transaction (the park's or the FAILED write's, inside a savepoint of the caller's, so
-- this write can never stop them). The next running number of the run under a lock of its own. A work item of another run, or a value
-- out of its column's rule, is refused (22023 RUN_FAILURE_INPUT_INVALID, 23514). Returns the running number.
CREATE OR REPLACE FUNCTION core.record_run_failure(p_run_id uuid, p_work_item_id uuid, p_outcome text, p_code text, p_step text,
  p_path_ref text, p_call_site_key text, p_place text, p_refused_prompt_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_no integer;
BEGIN
  IF p_run_id IS NULL OR p_work_item_id IS NULL OR p_outcome IS NULL OR p_code IS NULL
    OR NOT EXISTS (SELECT 1 FROM core.work_item AS item WHERE item.work_item_id = p_work_item_id AND item.run_id = p_run_id) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_FAILURE_INPUT_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('core:run-failure:' || p_run_id::text, 0));
  SELECT COALESCE(pg_catalog.max(failure.failure_no), 0) + 1 INTO v_no FROM core.run_failure AS failure WHERE failure.run_id = p_run_id;
  INSERT INTO core.run_failure (run_id, failure_no, work_item_id, outcome, code, step, path_ref, call_site_key, place, refused_prompt_id)
  VALUES (p_run_id, v_no, p_work_item_id, p_outcome, p_code, p_step, p_path_ref, p_call_site_key, COALESCE(p_place, ''), p_refused_prompt_id);
  RETURN v_no;
END
$$;

-- Whether a refused prompt of the run would be kept: PROMPT (fewer than five rows), COUNT (its code and key only, up to 200), FULL, or
-- NOT_LIVE. Asked first, so the runner seals and sends a prompt only when it would be kept; the writer below decides again under the lock.
CREATE OR REPLACE FUNCTION identity.read_refused_prompt_room(p_run_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_run_id IS NULL OR identity.web_evidence_run_owner(p_run_id) IS NULL THEN RETURN 'NOT_LIVE'; END IF;
  SELECT COALESCE(pg_catalog.max(refused.refusal_no), 0) INTO v_rows FROM identity.refused_prompt AS refused WHERE refused.run_id = p_run_id;
  RETURN CASE WHEN v_rows < 5 THEN 'PROMPT' WHEN v_rows < 200 THEN 'COUNT' ELSE 'FULL' END;
END
$$;

-- One refused prompt, under the run's web-evidence lock (0132's: a deletion that commits meanwhile is waited for, then found). The
-- next number of the run: among the first five, a sealed prompt handed in is kept (STORED); otherwise, up to 200, the code and the key
-- only (COUNTED: past five whatever was handed in, or no prompt handed in); past 200 nothing (FULL); a run that is not a live private
-- debate, nothing (NOT_LIVE). {outcome, refusal_no, prompt_id}: the id is the one a failure's row names it by.
CREATE OR REPLACE FUNCTION identity.record_refused_prompt(p_run_id uuid, p_prompt_id uuid, p_code text, p_call_site_key text,
  p_content jsonb, p_attestation bytea) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_owner uuid;
  v_no integer;
BEGIN
  IF p_run_id IS NULL OR p_prompt_id IS NULL OR p_code IS NULL OR p_call_site_key IS NULL OR (p_content IS NULL) <> (p_attestation IS NULL) THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='REFUSED_PROMPT_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:web-evidence:' || p_run_id::text, 0));
  v_owner := identity.web_evidence_run_owner(p_run_id);
  IF v_owner IS NULL THEN RETURN pg_catalog.jsonb_build_object('outcome', 'NOT_LIVE', 'refusal_no', NULL, 'prompt_id', NULL); END IF;
  SELECT COALESCE(pg_catalog.max(refused.refusal_no), 0) + 1 INTO v_no FROM identity.refused_prompt AS refused WHERE refused.run_id = p_run_id;
  IF v_no > 200 THEN RETURN pg_catalog.jsonb_build_object('outcome', 'FULL', 'refusal_no', NULL, 'prompt_id', NULL); END IF;
  INSERT INTO identity.refused_prompt (prompt_id, run_id, refusal_no, owner_ref, code, call_site_key, content_ciphertext, content_attestation)
  VALUES (p_prompt_id, p_run_id, v_no, v_owner, p_code, p_call_site_key,
    CASE WHEN v_no <= 5 THEN p_content END, CASE WHEN v_no <= 5 THEN p_attestation END);
  RETURN pg_catalog.jsonb_build_object('outcome', CASE WHEN v_no <= 5 AND p_content IS NOT NULL THEN 'STORED' ELSE 'COUNTED' END,
    'refusal_no', v_no, 'prompt_id', p_prompt_id);
END
$$;

-- 4. The passage sweep's (the cross-account marker) ------------------------------------------------------------------------------
-- The debates holding refused prompts that the sweep may wipe: on which nothing runs and no recent failure holds the texts (0253's
-- reading of 0139's rule: a failed debate keeps its refused prompts for the 30 days it keeps its page texts), or that are no live
-- private debate any more, oldest first, at most p_limit (1 to 500): a JSON array of run ids. It reads only and takes no lock.
CREATE OR REPLACE FUNCTION identity.read_debates_holding_refused_prompts(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='REFUSED_PROMPT_WIPE_INVALID';
  END IF;
  -- One row per run first (materialized, so the planner does not push the rules back down to each row): each rule is asked once per run.
  RETURN COALESCE((SELECT pg_catalog.jsonb_agg(held.run_id ORDER BY held.since, held.run_id) FROM (
      WITH runs AS MATERIALIZED (SELECT refused.run_id, pg_catalog.min(refused.refused_at) AS since FROM identity.refused_prompt AS refused
        GROUP BY refused.run_id)
      SELECT runs.run_id, runs.since FROM runs
      WHERE identity.web_evidence_run_owner(runs.run_id) IS NULL OR COALESCE(identity.debate_nothing_runs_after_hold(runs.run_id), false)
      ORDER BY runs.since, runs.run_id LIMIT p_limit) AS held), '[]'::jsonb);
END
$$;

-- One debate's refused prompts, under its run's web-evidence lock as the passage wipe takes it, asked again under the lock: only when
-- nothing runs on it and no recent failure holds its texts (the same rule), or it is no live private debate. Returns how many rows went. One run per call, so the sweep holds each run's
-- lock only for that run's own statement, never for the whole pass.
CREATE OR REPLACE FUNCTION identity.wipe_refused_prompts(p_run_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_run_id IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='REFUSED_PROMPT_WIPE_INVALID';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:web-evidence:' || p_run_id::text, 0));
  IF identity.web_evidence_run_owner(p_run_id) IS NOT NULL AND NOT COALESCE(identity.debate_nothing_runs_after_hold(p_run_id), false) THEN
    RETURN 0;
  END IF;
  DELETE FROM identity.refused_prompt AS refused WHERE refused.run_id = p_run_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END
$$;

-- 5. The later Team page list (no login's yet) ------------------------------------------------------------------------------------
-- The runs with a failure written in the last p_days days (1 to 90), newest failure first, at most p_limit runs (1 to 500): {from, runs:
-- [{run_id, failures: [{failure_no, work_item_id, failed_at, outcome, code, step, path_ref, call_site_key, place, refused_prompt_id}],
-- refused_prompts: [{prompt_id, refusal_no, refused_at, code, call_site_key, kept}]}]}. `kept`: the prompt itself is stored (the first five). Ids,
-- codes, keys and positions only: a refused prompt is opened only under its debate's own key, by a door of its own.
CREATE OR REPLACE FUNCTION core.read_run_failures(p_days integer, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  v_from timestamptz;
BEGIN
  IF p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='RUN_FAILURES_INPUT_INVALID';
  END IF;
  v_from := pg_catalog.clock_timestamp() - pg_catalog.make_interval(days => p_days);
  RETURN pg_catalog.jsonb_build_object('from', v_from, 'runs', COALESCE((
    SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'run_id', listed.run_id,
        'failures', (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('failure_no', failure.failure_no,
            'work_item_id', failure.work_item_id, 'failed_at', failure.failed_at, 'outcome', failure.outcome, 'code', failure.code,
            'step', failure.step, 'path_ref', failure.path_ref, 'call_site_key', failure.call_site_key, 'place', failure.place,
            'refused_prompt_id', failure.refused_prompt_id) ORDER BY failure.failure_no)
          FROM core.run_failure AS failure WHERE failure.run_id = listed.run_id AND failure.failed_at >= v_from),
        'refused_prompts', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('prompt_id', refused.prompt_id, 'refusal_no', refused.refusal_no,
            'refused_at', refused.refused_at, 'code', refused.code, 'call_site_key', refused.call_site_key,
            'kept', refused.content_ciphertext IS NOT NULL) ORDER BY refused.refusal_no)
          FROM identity.refused_prompt AS refused WHERE refused.run_id = listed.run_id), '[]'::jsonb))
      ORDER BY listed.newest DESC, listed.run_id)
    FROM (SELECT failure.run_id, pg_catalog.max(failure.failed_at) AS newest FROM core.run_failure AS failure
      WHERE failure.failed_at >= v_from GROUP BY failure.run_id ORDER BY pg_catalog.max(failure.failed_at) DESC, failure.run_id
      LIMIT p_limit) AS listed), '[]'::jsonb));
END
$$;

-- 6. One owner, and what it must be able to do ----------------------------------------------------------------------------------
-- The owner of 0139's deletion (0115's export owner), which owns 0139's rule and its readers and 0253's, takes the two tables and every
-- function here, so each definer runs as the role that may read the rows it reads. The step refuses to apply where that owner could not
-- read the work items, the attestation secrets and the accounts, or run 0253's reading of 0139's rule and 0132's owner read, and where
-- the runner's role (debateai_runtime, beside the cross-account marker that may run the writers, checked below) could not reach the
-- two schemas: a server with separate roles fails here, not at the first failure.
-- n1: reviewed gives only the two new tables and eight new functions the owner of 0139's deletion and checks what that owner and the runner's role may use; touches no earlier object
DO $failure_says_what_and_where_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner) INTO STRICT v_owner FROM pg_catalog.pg_proc AS p
    WHERE p.oid = 'identity.wipe_debate_passages(uuid,text)'::regprocedure;
  FOREACH v_name IN ARRAY ARRAY['core.run_failure', 'identity.refused_prompt'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['core.reject_run_failure_change()', 'identity.guard_refused_prompt()',
    'core.record_run_failure(uuid,uuid,text,text,text,text,text,text,uuid)', 'identity.read_refused_prompt_room(uuid)',
    'identity.record_refused_prompt(uuid,uuid,text,text,jsonb,bytea)', 'identity.read_debates_holding_refused_prompts(integer)', 'identity.wipe_refused_prompts(uuid)',
    'core.read_run_failures(integer,integer)'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  IF NOT pg_catalog.has_schema_privilege(v_owner, 'core', 'USAGE')
    OR NOT pg_catalog.has_schema_privilege(v_owner, 'identity', 'USAGE')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'core.work_item', 'run_id', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'core.work_item', 'work_item_id', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'core.run_content_attestation_secret', 'run_id', 'SELECT')
    OR NOT pg_catalog.has_column_privilege(v_owner, 'identity."user"', 'owner_ref', 'SELECT')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.debate_nothing_runs_after_hold(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT pg_catalog.has_schema_privilege('debateai_runtime', 'core', 'USAGE')
    OR NOT pg_catalog.has_schema_privilege('debateai_runtime', 'identity', 'USAGE') THEN
    RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='FAILURE_SAYS_WHAT_AND_WHERE_OWNER_UNABLE';
  END IF;
END
$failure_says_what_and_where_owner$;

-- 7. Grants --------------------------------------------------------------------------------------------------------------------
-- Only the new objects. The two writers, the room's question and the sweep's wipe to the cross-account marker (the runner's login, as 0171 moved 0139's
-- writers); the list to no login (a later door calls it as its owner); the guards to nobody.
REVOKE ALL ON core.run_failure, identity.refused_prompt
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
REVOKE ALL ON FUNCTION core.reject_run_failure_change(), identity.guard_refused_prompt(),
  core.record_run_failure(uuid,uuid,text,text,text,text,text,text,uuid),
  identity.read_refused_prompt_room(uuid), identity.record_refused_prompt(uuid,uuid,text,text,jsonb,bytea), identity.read_debates_holding_refused_prompts(integer), identity.wipe_refused_prompts(uuid),
  core.read_run_failures(integer,integer)
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts,debateai_staff_security_owner;
GRANT EXECUTE ON FUNCTION core.record_run_failure(uuid,uuid,text,text,text,text,text,text,uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_refused_prompt_room(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.record_refused_prompt(uuid,uuid,text,text,jsonb,bytea) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.read_debates_holding_refused_prompts(integer) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION identity.wipe_refused_prompts(uuid) TO debateai_rls_all_accounts;

-- 8. THE CONTRACT THIS FILE CLAIMS, checked rather than assumed -----------------------------------------------------------------
DO $failure_says_what_and_where_contract$
DECLARE
  v_name text;
  v_role text;
BEGIN
  FOREACH v_name IN ARRAY ARRAY['core.run_failure', 'identity.refused_prompt'] LOOP
    IF pg_catalog.to_regclass(v_name) IS NULL
      OR (SELECT c.relrowsecurity FROM pg_catalog.pg_class AS c WHERE c.oid = pg_catalog.to_regclass(v_name))
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name)
        AND t.tgname = 'reject_truncate' AND NOT t.tgisinternal)
      OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = pg_catalog.to_regclass(v_name)
        AND t.tgname IN ('reject_change', 'guard_refused_prompt') AND NOT t.tgisinternal AND t.tgenabled = 'O') THEN
      RAISE EXCEPTION 'FAILURE_SAYS_WHAT_AND_WHERE_CONTRACT table %', v_name;
    END IF;
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts', 'debateai_staff_security_owner'] LOOP
      IF pg_catalog.has_table_privilege(v_role, v_name, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION 'FAILURE_SAYS_WHAT_AND_WHERE_CONTRACT table privilege % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS t WHERE t.tgrelid = 'identity.refused_prompt'::regclass
      AND t.tgname = 'aaa_enforce_web_evidence_content' AND NOT t.tgisinternal AND t.tgenabled = 'O')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint AS k WHERE k.conrelid = 'identity.refused_prompt'::regclass AND k.contype = 'f'
      AND k.confrelid = 'core.run_content_attestation_secret'::regclass AND k.confdeltype = 'c') THEN
    RAISE EXCEPTION 'FAILURE_SAYS_WHAT_AND_WHERE_CONTRACT refused prompt';
  END IF;
  FOREACH v_name IN ARRAY ARRAY[
    'core.record_run_failure(uuid,uuid,text,text,text,text,text,text,uuid)', 'identity.read_refused_prompt_room(uuid)',
    'identity.record_refused_prompt(uuid,uuid,text,text,jsonb,bytea)', 'identity.read_debates_holding_refused_prompts(integer)', 'identity.wipe_refused_prompts(uuid)', 'core.read_run_failures(integer,integer)',
    'identity.guard_refused_prompt()'
  ] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS p WHERE p.oid = pg_catalog.to_regprocedure(v_name)
        AND p.prosecdef AND p.proconfig = '{search_path=pg_catalog}'::text[]) THEN
      RAISE EXCEPTION 'FAILURE_SAYS_WHAT_AND_WHERE_CONTRACT definers %', v_name;
    END IF;
    -- The two writers, the room's question and the wipe the marker's alone; the list and the guard no login's.
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime',
      'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF pg_catalog.has_function_privilege(v_role, v_name, 'EXECUTE') IS DISTINCT FROM (v_role = CASE v_name
          WHEN 'core.record_run_failure(uuid,uuid,text,text,text,text,text,text,uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_refused_prompt_room(uuid)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.record_refused_prompt(uuid,uuid,text,text,jsonb,bytea)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.read_debates_holding_refused_prompts(integer)' THEN 'debateai_rls_all_accounts'
          WHEN 'identity.wipe_refused_prompts(uuid)' THEN 'debateai_rls_all_accounts'
          ELSE '' END) THEN
        RAISE EXCEPTION 'FAILURE_SAYS_WHAT_AND_WHERE_CONTRACT privileges % %', v_role, v_name;
      END IF;
    END LOOP;
  END LOOP;
END
$failure_says_what_and_where_contract$;
