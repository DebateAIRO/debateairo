-- 0250 · One check for a dig on a public debate, which proposes a version that may be public (migrations/lineage/README.md "One
-- check for a dig, with a proposed version (0250)").
--
-- Plain words. A dig on a public debate was judged twice before it could change the public page: the runner's contribution check,
-- then the general publication check on the same texts. Now one AI check judges every text of the dig that would go public, one kind
-- of text a call. When it does not allow them, it names which texts are the problem and, unless the dig is off topic, offers one
-- version of exactly those texts. The refusal is kept as it always was: the dig is private, the path is free for others at once. The
-- person may then send a version: each named text as offered, in their own words, or taken out where the page can do without it. Only
-- that, the owner's own submission, re-opens the refused dig: it takes a new turn at the end of its path's line, is written again onto
-- the path's newest text if the path moved meanwhile, and is judged again, fresh, by the same check. A version that is the check's own
-- offer as it was, on a path that did not move, is read by one small call that reads only the texts the offer changed and never what
-- the person wrote; allowed, it goes public recorded as such (OFFER_CHECKED); refused, a new offer. Three versions in the person's
-- own words may be refused; after that only the offer as it was may be sent. Allowed, a dig goes on the page as any allowed dig does; refused, a new offer, and the path is free again. A round whose check could not run
-- is tried again as a first check is (0196's attempts), from the same version. Each round's verdict and reason stay as the record of
-- the version it judged. A dig for which the person typed nothing and that read no web page is allowed with no check at all ("nothing
-- new came in"), and so are the rewrites above it and the main answer it updates; each is recorded as such.
--
--   dig_check.verdict           one row per round of a dig's check: ALLOWED, REFUSED, NOTHING_NEW or OFFER_CHECKED (with the round
--                               whose offer it was), the reason (a code), whether the check found a refused text possibly illegal,
--                               the row it judged and the path's text that row was written on, the pointers of the texts it named
--                               (codes, never text), its offer, sealed under the DIG's run key, and the settings version its calls were
--                               charged under (0169's rule for every piece). Insert only; it goes with its contribution.
--   dig_check.submission        one row per version the owner sent for a re-check (round 2 on): the version, sealed under the dig's
--                               key, the pointers of the texts the person changed, when it was sent and when it was opened (it waits
--                               while the person's month has no room). Insert, then opened once; it goes with its contribution.
--   dig_check.part_answer       each part of a round's check its AI answered, by the hash of that part's material, the answer sealed
--                               under the dig's key: a later try of the round asks again only the parts that did not answer. Insert only.
--   dig_check.page_unchecked    one row per text of a NOTHING_NEW dig (the rewrite above it, the main answer) that went on the page
--                               with no check, so the record shows why none ran. Insert only; it goes with its contribution.
--   dig_check.record_verdict    the runner's verdict on the round now open, and the contribution settled with it in one transaction
--                               (ALLOWED or REFUSED under the round's check id; a first refusal keeps 0206's reason row as before).
--   dig_check.record_part_answer / dig_check.read_part_answers
--                               the runner's: a part's answer kept for the round open, and the answers kept for a round.
--   dig_check.read_rounds       the runner's read of a dig's rounds and versions (sealed).
--   dig_check.read_own_rounds   the owner's own read of their dig's rounds, on the request login, for their own dig only.
--   dig_check.submit            the owner's version for the newest refusal that carries a proposal: kept, and opened at once when the
--                               API found room in their month (the contribution goes back to unsettled in that transaction), else waiting.
--   dig_check.open_own_waiting  the owner's waiting version opened, when the API finds room in their month on their next read.
--   dig_check.open_waiting      opening a waiting version: no login's; open_own_waiting asks it.
--   dig_check.take_round_turn   the runner's new turn for an opened round, at the end of the path's line.
--   dig_check.read_nothing_new / dig_check.record_page_unchecked
--                               the API's sweep: which digs were allowed with nothing new, and the record of a text copied unchecked.
-- What changes in earlier objects, each so that a re-opened dig is read as its newest round and every earlier round as history:
--   identity.path_update_turn            its attempt CHECK also takes 102 and on: round r's try t is attempt 102 + 3 x (r - 2) + t (1 to 3
--                                        stay 0196's).
--   identity.guard_public_debate_record  a contribution settled REFUSED may go back to unsettled, only inside the transaction that
--                                        opened its owner's submission (dig_check.submit or dig_check.open_waiting).
--   identity.path_line_entries           a public dig's turn superseded by a later round's is hidden: an earlier round's text is never a
--                                        base, never read by a later prompt and never on the page; and a public dig's turn with no row
--                                        whose contribution is settled reads FAILED, so it never makes a later turn wait.
--   identity.read_public_page_owed       a dig's own row goes on the page only from its newest round.
--   identity.read_own_dig_refusals       a dig refused again after its owner's version is told the reason of its newest round (0206's
--                                        row keeps the first); the reasons of every round are in dig_check.read_own_rounds.
-- And one trigger on 0137's contributions: when a contribution's name goes (the dig erased, the account closed), the owner's reference
-- goes from its versions too.
-- No question, answer or path text is stored or returned in the clear: ids, codes, pointers, times and sealed envelopes.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: drained
-- n1: keeps-verifier
--   drained         it swaps 0196's CHECK on identity.path_update_turn's attempt for a wider one, adds a trigger to 0137's contributions and
--                   restates four earlier functions in place (0137's contribution guard as 0196 left it, 0138's line rule as 0197 left it,
--                   0147's page list as 0150 left it, 0206's reader of a person's dig refusals); their steps' postconditions digest them
--                   (amendsPostconditionsOf). Every restated function keeps its signature and its results for every dig with no submission,
--                   which is every dig the release before can make.
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--   row security    outside 0130's scope rule: no login can SELECT a new table; the owner's functions answer only inside the owner's own
--                   signed-in request (0130's context), never outside a request.
--   cost rule       one re-check of an owner's opens at a time (dig_check.other_round_open); 0196's attempt opener, which re-opens a round
--                   its check could not finish, does not ask it: that rule is about what a person is charged at once, not about safety, and
--                   an attempt only re-opens a round the person already opened.
--
-- Replay-safe in the repository's form: CREATE SCHEMA / TABLE IF NOT EXISTS, DROP/ADD CONSTRAINT by name, DROP TRIGGER IF EXISTS before
-- CREATE TRIGGER, CREATE OR REPLACE FUNCTION, core.install_truncate_guard (idempotent, 0056).

CREATE SCHEMA IF NOT EXISTS dig_check;
GRANT USAGE ON SCHEMA dig_check TO debateai_rls_all_accounts;
GRANT USAGE ON SCHEMA dig_check TO debateai_billing_runtime;

-- 1. A round's turn ---------------------------------------------------------------------------------------------------------------
ALTER TABLE identity.path_update_turn DROP CONSTRAINT IF EXISTS path_update_turn_attempt_check;
ALTER TABLE identity.path_update_turn ADD CONSTRAINT path_update_turn_attempt_check CHECK (attempt BETWEEN 1 AND 3 OR attempt BETWEEN 102 AND 32100);

-- 2. The tables -----------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS dig_check.verdict (
  dig_run_id uuid NOT NULL REFERENCES identity.public_contribution(dig_run_id) ON DELETE CASCADE,
  round smallint NOT NULL CONSTRAINT verdict_round_check CHECK (round BETWEEN 1 AND 9999),
  verdict text NOT NULL CONSTRAINT verdict_verdict_check CHECK (verdict IN ('ALLOWED','REFUSED','NOTHING_NEW','OFFER_CHECKED')),
  reason text CONSTRAINT verdict_reason_check CHECK (reason IS NULL OR reason IN ('CONTENT','PERSONAL','OFF_TOPIC','UNSURE')),
  check_ref uuid NOT NULL,
  judged_update_id uuid,
  judged_base_kind text CONSTRAINT verdict_base_check CHECK (judged_base_kind IS NULL OR judged_base_kind IN ('PATH_REWRITE','PATH_UPDATE')),
  judged_base_id uuid,
  problem_pointers text[] NOT NULL DEFAULT '{}'::text[] CONSTRAINT verdict_pointers_check CHECK (pg_catalog.cardinality(problem_pointers) <= 400
    AND pg_catalog.array_to_string(problem_pointers, ',') ~ '^[a-z_/0-9,]*$'),
  proposal_ciphertext jsonb CONSTRAINT verdict_proposal_check CHECK (proposal_ciphertext IS NULL OR (jsonb_typeof(proposal_ciphertext) = 'object'
    AND octet_length(proposal_ciphertext::text) <= 524288)),
  proposal_attestation bytea,
  settings_version bigint CONSTRAINT verdict_settings_version_check CHECK (settings_version IS NULL OR settings_version > 0),
  possibly_illegal boolean NOT NULL DEFAULT false,
  taken_from_round smallint,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT verdict_pkey PRIMARY KEY (dig_run_id, round),
  CONSTRAINT verdict_shape CHECK (
    (verdict = 'REFUSED') = (reason IS NOT NULL)
    AND (verdict = 'REFUSED' OR (pg_catalog.cardinality(problem_pointers) = 0 AND proposal_ciphertext IS NULL))
    AND (reason IS DISTINCT FROM 'OFF_TOPIC' OR proposal_ciphertext IS NULL)
    AND (proposal_ciphertext IS NULL) = (proposal_attestation IS NULL)
    AND (verdict = 'NOTHING_NEW' OR judged_update_id IS NOT NULL)
    AND (verdict <> 'NOTHING_NEW' OR round = 1)
    AND (judged_base_kind IS NULL) = (judged_base_id IS NULL)
    AND (NOT possibly_illegal OR reason = 'CONTENT')
    AND (verdict = 'OFFER_CHECKED') = (taken_from_round IS NOT NULL)
    AND (taken_from_round IS NULL OR taken_from_round = round - 1))
);
SELECT core.install_truncate_guard('dig_check.verdict');

CREATE TABLE IF NOT EXISTS dig_check.submission (
  dig_run_id uuid NOT NULL REFERENCES identity.public_contribution(dig_run_id) ON DELETE CASCADE,
  round smallint NOT NULL CONSTRAINT submission_round_check CHECK (round BETWEEN 2 AND 9999),
  owner_ref uuid REFERENCES identity."user"(owner_ref) ON DELETE CASCADE,
  content_ciphertext jsonb NOT NULL CONSTRAINT submission_content_check CHECK (jsonb_typeof(content_ciphertext) = 'object'
    AND octet_length(content_ciphertext::text) <= 524288),
  content_attestation bytea NOT NULL,
  edited_pointers text[] NOT NULL DEFAULT '{}'::text[] CONSTRAINT submission_pointers_check CHECK (pg_catalog.cardinality(edited_pointers) <= 400
    AND pg_catalog.array_to_string(edited_pointers, ',') ~ '^[a-z_/0-9,]*$'),
  submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  opened_at timestamptz,
  opened_xid xid8,
  CONSTRAINT submission_pkey PRIMARY KEY (dig_run_id, round),
  CONSTRAINT submission_opened_shape CHECK ((opened_at IS NULL) = (opened_xid IS NULL))
);
CREATE INDEX IF NOT EXISTS submission_owner ON dig_check.submission (owner_ref);
CREATE INDEX IF NOT EXISTS submission_waiting ON dig_check.submission (submitted_at) WHERE opened_at IS NULL;
SELECT core.install_truncate_guard('dig_check.submission');

-- Each part of a round's check its AI answered, kept so that a later try of the same round asks again only the parts that did not
-- answer: a paid answer is never bought twice. Keyed by the SHA-256 of the part's material (its fields, never its per-call marker), so an
-- answer is only ever this part's own; the answer itself sealed under the dig's key. Insert only; it goes with its contribution.
CREATE TABLE IF NOT EXISTS dig_check.part_answer (
  dig_run_id uuid NOT NULL REFERENCES identity.public_contribution(dig_run_id) ON DELETE CASCADE,
  round smallint NOT NULL CONSTRAINT part_answer_round_check CHECK (round BETWEEN 1 AND 9999),
  part_key text NOT NULL CONSTRAINT part_answer_key_check CHECK (part_key ~ '^[0-9a-f]{64}$'),
  answer_ciphertext jsonb NOT NULL CONSTRAINT part_answer_answer_check CHECK (jsonb_typeof(answer_ciphertext) = 'object'
    AND octet_length(answer_ciphertext::text) <= 524288),
  answer_attestation bytea NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT part_answer_pkey PRIMARY KEY (dig_run_id, round, part_key)
);
SELECT core.install_truncate_guard('dig_check.part_answer');

CREATE TABLE IF NOT EXISTS dig_check.page_unchecked (
  source_id uuid PRIMARY KEY,
  dig_run_id uuid NOT NULL REFERENCES identity.public_contribution(dig_run_id) ON DELETE CASCADE,
  kind text NOT NULL CONSTRAINT page_unchecked_kind_check CHECK (kind IN ('PATH','MAIN_ANSWER')),
  basis text NOT NULL CONSTRAINT page_unchecked_basis_check CHECK (basis = 'NOTHING_NEW'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS page_unchecked_dig ON dig_check.page_unchecked (dig_run_id);
SELECT core.install_truncate_guard('dig_check.page_unchecked');

-- The guards. A verdict and an unchecked text never change. A submission changes in two ways only: opened, from waiting, in the very
-- transaction that writes it; and its owner's reference going, once its contribution's has gone. A submission written opened is opened
-- by the transaction that writes it. Each goes only with its contribution or its account (the cascades, fired from another row's
-- delete); a delete asked of the table itself is refused, 55000 DIG_CHECK_APPEND_ONLY, whoever asks.
CREATE OR REPLACE FUNCTION dig_check.guard_record() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_catalog.pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_CHECK_APPEND_ONLY';
  END IF;
  IF TG_TABLE_NAME = 'submission' THEN
    v_new := pg_catalog.to_jsonb(NEW);
    IF TG_OP = 'INSERT' THEN
      IF (v_new->>'opened_xid') IS NULL OR (v_new->>'opened_xid')::xid8 = pg_catalog.pg_current_xact_id() THEN RETURN NEW; END IF;
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_CHECK_APPEND_ONLY';
    END IF;
    v_old := pg_catalog.to_jsonb(OLD);
    IF (v_old->>'opened_at') IS NULL AND (v_new->>'opened_at') IS NOT NULL
      AND (v_new->>'opened_xid')::xid8 = pg_catalog.pg_current_xact_id()
      AND (v_new - 'opened_at' - 'opened_xid') = (v_old - 'opened_at' - 'opened_xid') THEN
      RETURN NEW;
    END IF;
    IF (v_old->>'owner_ref') IS NOT NULL AND (v_new->>'owner_ref') IS NULL AND (v_new - 'owner_ref') = (v_old - 'owner_ref')
      AND NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
        WHERE contribution.dig_run_id = (v_old->>'dig_run_id')::uuid AND contribution.owner_ref IS NOT NULL) THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_CHECK_APPEND_ONLY';
END;
$$;
DROP TRIGGER IF EXISTS guard_record ON dig_check.verdict;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON dig_check.verdict FOR EACH ROW EXECUTE FUNCTION dig_check.guard_record();
DROP TRIGGER IF EXISTS guard_record ON dig_check.submission;
CREATE TRIGGER guard_record BEFORE INSERT OR UPDATE OR DELETE ON dig_check.submission FOR EACH ROW EXECUTE FUNCTION dig_check.guard_record();

-- When a contribution's name goes (0137's forget of an erased dig, or the account's own deletion), the owner's reference goes from
-- its versions too: nothing of this step keeps a person's reference their contribution no longer keeps.
CREATE OR REPLACE FUNCTION dig_check.forget_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE dig_check.submission SET owner_ref = NULL WHERE dig_run_id = NEW.dig_run_id AND owner_ref IS NOT NULL;
  RETURN NEW;
END;
$$;
-- When a contribution is settled with a round's turn still unwritten (its public material gone, a review hiding it, the stale sweep),
-- that turn ends FAILED in the same step, while the dig's private content is still there to write it under: the line keeps a record
-- of every turn, and a FAILED turn is retried as a first check's is (0196).
CREATE OR REPLACE FUNCTION dig_check.close_unwritten_round() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  -- An ordinary settle has no round turn left unwritten: it opens no subtransaction.
  IF NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS turn WHERE turn.run_id = NEW.dig_run_id AND turn.kind = 'PUBLIC_DIG' AND turn.climb_step = 0
      AND turn.attempt > 100 AND NOT EXISTS (SELECT 1 FROM identity.path_update AS written WHERE written.update_id = turn.update_id)) THEN
    RETURN NEW;
  END IF;
  IF NOT COALESCE(core.run_private_content_is_live(NEW.dig_run_id), false) THEN RETURN NEW; END IF;
  -- Never the reason a settle, a hide or a take-down fails: a row the runner writes at the same moment wins (ON CONFLICT), and a dig whose
  -- deletion or account closing committed meanwhile keeps no row (0132's PRIVATE_CONTENT_ERASED); the line's own rule reads such a turn
  -- FAILED anyway. Any other error is not this trigger's to hide.
  BEGIN
    INSERT INTO identity.path_update (update_id, run_id, owner_ref, parent_run_id, position_ref, based_on_kind, based_on_id, outcome, failure_code,
      changed, fate_before, fate_after, writer_lineage, checker_lineage, rounds, artifact_refs, content_ciphertext)
    SELECT turn.update_id, turn.run_id, turn.owner_ref, turn.parent_run_id, turn.position_ref, NULL, NULL, 'FAILED', 'DIG_ROUND_UNWRITTEN',
      NULL, 'SET_ASIDE', NULL, NULL, NULL, 0, '[]'::jsonb, NULL
    FROM identity.path_update_turn AS turn
    WHERE turn.run_id = NEW.dig_run_id AND turn.kind = 'PUBLIC_DIG' AND turn.climb_step = 0 AND turn.attempt > 100
      AND NOT EXISTS (SELECT 1 FROM identity.path_update AS written WHERE written.update_id = turn.update_id)
    ON CONFLICT (update_id) DO NOTHING;
  EXCEPTION WHEN object_not_in_prerequisite_state THEN
    IF SQLERRM <> 'PRIVATE_CONTENT_ERASED' THEN RAISE; END IF;
  END;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS dig_check_close_unwritten_round ON identity.public_contribution;
CREATE TRIGGER dig_check_close_unwritten_round AFTER UPDATE OF outcome ON identity.public_contribution
FOR EACH ROW WHEN (OLD.outcome IS NULL AND NEW.outcome IS NOT NULL) EXECUTE FUNCTION dig_check.close_unwritten_round();

DROP TRIGGER IF EXISTS dig_check_forget_owner ON identity.public_contribution;
CREATE TRIGGER dig_check_forget_owner AFTER UPDATE OF owner_ref ON identity.public_contribution
FOR EACH ROW WHEN (OLD.owner_ref IS NOT NULL AND NEW.owner_ref IS NULL) EXECUTE FUNCTION dig_check.forget_owner();
DROP TRIGGER IF EXISTS guard_record ON dig_check.part_answer;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON dig_check.part_answer FOR EACH ROW EXECUTE FUNCTION dig_check.guard_record();
DROP TRIGGER IF EXISTS guard_record ON dig_check.page_unchecked;
CREATE TRIGGER guard_record BEFORE UPDATE OR DELETE ON dig_check.page_unchecked FOR EACH ROW EXECUTE FUNCTION dig_check.guard_record();

-- 3. The contribution guard (0137, as 0196 left it) -------------------------------------------------------------------------------
-- One more change a contribution row allows: REFUSED back to unsettled, its check reference and time with it, only in the transaction
-- that opened its owner's submission. The check that reads the submission runs only on that change, so no other update of a
-- contribution reads a table of this step. Everything else is 0196's, word for word.
CREATE OR REPLACE FUNCTION identity.guard_public_debate_record() RETURNS trigger
LANGUAGE plpgsql
SET search_path=pg_catalog
AS $$
DECLARE
  v_kind text := COALESCE(TG_ARGV[0], '');
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := pg_catalog.to_jsonb(OLD);
    v_new := pg_catalog.to_jsonb(NEW);
    IF v_kind = 'contribution' THEN
      IF (v_old->>'outcome') IS NULL AND (v_new->>'outcome') IS NOT NULL
        AND (v_new - 'outcome' - 'check_ref' - 'checked_at') = (v_old - 'outcome' - 'check_ref' - 'checked_at') THEN
        RETURN NEW;
      END IF;
      -- 0196: reopened for a later attempt, in the very transaction that opened it.
      IF (v_old->>'outcome') = 'UNAVAILABLE' AND (v_new->>'outcome') IS NULL AND (v_new->>'check_ref') IS NULL AND (v_new->>'checked_at') IS NULL
        AND (v_new - 'outcome' - 'check_ref' - 'checked_at') = (v_old - 'outcome' - 'check_ref' - 'checked_at')
        AND EXISTS (SELECT 1 FROM identity.dig_attempt AS opened WHERE opened.dig_run_id = (v_old->>'dig_run_id')::uuid
          AND opened.step = 'CONTRIBUTION' AND opened.opened_xid = pg_catalog.pg_current_xact_id()) THEN
        RETURN NEW;
      END IF;
      -- 0250: re-opened by its owner's submission, in the very transaction that opened it.
      IF (v_old->>'outcome') = 'REFUSED' AND (v_new->>'outcome') IS NULL AND (v_new->>'check_ref') IS NULL AND (v_new->>'checked_at') IS NULL
        AND (v_new - 'outcome' - 'check_ref' - 'checked_at') = (v_old - 'outcome' - 'check_ref' - 'checked_at') THEN
        IF EXISTS (SELECT 1 FROM dig_check.submission AS sent WHERE sent.dig_run_id = (v_old->>'dig_run_id')::uuid
            AND sent.owner_ref = (v_old->>'owner_ref')::uuid AND sent.opened_xid = pg_catalog.pg_current_xact_id()) THEN
          RETURN NEW;
        END IF;
      END IF;
    END IF;
    IF v_kind IN ('contribution','writer') AND (v_new->>'owner_ref') IS NULL
      AND (v_new - 'owner_ref') = (v_old - 'owner_ref') THEN
      RETURN NEW;
    END IF;
    IF v_kind = 'free' AND (v_old->>'outcome') IS NULL AND (v_new->>'outcome') IS NOT NULL
      AND (v_new - 'outcome' - 'publication_ref' - 'decided_at') = (v_old - 'outcome' - 'publication_ref' - 'decided_at') THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_DEBATE_APPEND_ONLY';
  END IF;
  IF identity.forget_scope_open('public_debate')
    OR (v_kind = 'writer' AND NOT EXISTS (SELECT 1 FROM identity.investigation_closing AS closing
      WHERE closing.investigation_id = (pg_catalog.to_jsonb(OLD)->>'investigation_id')::uuid
        AND closing.report_version = (pg_catalog.to_jsonb(OLD)->>'report_version')::integer))
    OR (v_kind IN ('free','charge') AND NOT EXISTS (SELECT 1 FROM identity."user" AS identity_user
      WHERE identity_user.owner_ref = (pg_catalog.to_jsonb(OLD)->>'owner_ref')::uuid)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='PUBLIC_DEBATE_APPEND_ONLY';
END;
$$;

-- 4. The line rule (0138, as 0197 left it) ----------------------------------------------------------------------------------------
-- 0197's, with one change: a public dig's turn that a later round of the same dig superseded (attempt 102 and on) is hidden, whatever
-- the dig's outcome, so an earlier round's text is never a base, never read by a later prompt and never shown.
CREATE OR REPLACE FUNCTION identity.path_line_entries(p_parent_run_id uuid, p_position_ref text)
RETURNS TABLE (source text, entry_id uuid, run_id uuid, position_ref text, taken_at timestamptz, state text, changed boolean,
  held boolean, hidden boolean)
LANGUAGE sql
STABLE
SET search_path=pg_catalog
AS $$
  SELECT 'PATH_REWRITE'::text, rewrite.rewrite_id, turn.run_id, turn.position_ref, turn.taken_at, COALESCE(rewrite.outcome, 'WRITING'),
    NULL::boolean, false, false
  FROM identity.path_rewrite_turn AS turn LEFT JOIN identity.path_rewrite AS rewrite ON rewrite.run_id = turn.run_id AND rewrite.attempt = turn.attempt
  WHERE turn.parent_run_id = p_parent_run_id AND (p_position_ref IS NULL OR turn.position_ref = p_position_ref)
  UNION ALL
  SELECT 'PATH_UPDATE'::text, turn.update_id, turn.run_id, turn.position_ref, turn.taken_at,
    -- A public dig's turn with no row whose contribution is settled will never be written by that turn: it holds nobody.
    COALESCE(path_update.outcome, CASE WHEN turn.kind = 'PUBLIC_DIG' AND EXISTS (SELECT 1 FROM identity.public_contribution AS settled
      WHERE settled.dig_run_id = turn.run_id AND settled.outcome IS NOT NULL) THEN 'FAILED' ELSE 'WRITING' END),
    path_update.changed,
    turn.kind = 'PUBLIC_DIG' AND EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
      WHERE contribution.dig_run_id = turn.run_id AND contribution.outcome IS NULL)
      AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later
        WHERE later.run_id = turn.run_id AND later.climb_step = turn.climb_step AND later.attempt > turn.attempt),
    turn.kind = 'PUBLIC_DIG' AND (NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
      WHERE contribution.dig_run_id = turn.run_id AND contribution.outcome = 'ALLOWED')
      OR EXISTS (SELECT 1 FROM identity.path_update_turn AS later
        WHERE later.run_id = turn.run_id AND later.climb_step = turn.climb_step AND later.attempt > turn.attempt AND later.attempt > 100))
  FROM identity.path_update_turn AS turn LEFT JOIN identity.path_update AS path_update ON path_update.update_id = turn.update_id
  WHERE turn.parent_run_id = p_parent_run_id AND (p_position_ref IS NULL OR turn.position_ref = p_position_ref)
$$;

-- 5. The page's list (0147, as 0150 left it) --------------------------------------------------------------------------------------
-- 0150's, with one change: a public dig's own row goes on the page only from its newest round (an earlier round's text was judged and
-- not allowed).
CREATE OR REPLACE FUNCTION identity.read_public_page_owed(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path=pg_catalog
AS $$
BEGIN
  IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_TREE_LIST_INVALID'; END IF;
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(owed) ORDER BY owed.recorded_at, owed.source_id)
    FROM (
      SELECT * FROM (
        SELECT 'PATH'::text AS kind, path_update.update_id AS source_id, 'identity.path_update'::text AS carrier, contribution.publication_ref,
          contribution.dig_run_id, turn.position_ref, path_update.run_id AS sealed_run_id, turn.climb_step AS step, path_update.recorded_at,
          path_update.fate_before, path_update.content_ciphertext AS content
        FROM identity.path_update AS path_update
          JOIN identity.path_update_turn AS turn ON turn.update_id = path_update.update_id
          JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = path_update.run_id
        WHERE contribution.outcome = 'ALLOWED' AND path_update.outcome <> 'FAILED' AND (turn.kind = 'PUBLIC_DIG' OR path_update.changed)
          AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later WHERE later.run_id = turn.run_id AND later.climb_step = turn.climb_step
            AND later.attempt > turn.attempt AND later.attempt > 100)
        UNION ALL
        SELECT 'MAIN_ANSWER', answer.update_id, 'identity.main_answer_update', contribution.publication_ref, contribution.dig_run_id, NULL, answer.run_id, NULL::smallint,
          answer.recorded_at, NULL::text, answer.content_ciphertext
        FROM identity.main_answer_update AS answer
          JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = answer.trigger_run_id
        WHERE contribution.outcome = 'ALLOWED' AND contribution.root_run_id = answer.run_id AND answer.outcome <> 'FAILED'
        UNION ALL
        SELECT 'MAIN_ANSWER', answer.update_id, 'identity.public_answer_update', answer.publication_ref, answer.run_id, NULL, answer.run_id, NULL::smallint,
          answer.recorded_at, NULL::text, answer.content_ciphertext
        FROM identity.public_answer_update AS answer WHERE answer.outcome <> 'FAILED'
      ) AS candidate
      WHERE NOT EXISTS (SELECT 1 FROM identity.public_debate_update AS copy WHERE copy.update_id = candidate.source_id)
        AND NOT EXISTS (SELECT 1 FROM identity.public_page_skip AS skip WHERE skip.source_id = candidate.source_id)
        AND NOT identity.public_review_row_closed(candidate.dig_run_id, candidate.recorded_at)
        AND core.run_is_published(core.run_of_publication(candidate.publication_ref), candidate.publication_ref)
      ORDER BY candidate.recorded_at, candidate.source_id LIMIT p_limit
    ) AS owed), '[]'::jsonb);
END;
$$;

-- 6. The reader of a person's dig refusals (0206) -------------------------------------------------------------------------------
-- 0206's, with one change: a contribution refused again after its owner's version gives the reason of its newest round (0206's own row
-- keeps the first round's). The reason of every round stays readable in dig_check.read_own_rounds.
CREATE OR REPLACE FUNCTION identity.read_own_dig_refusals(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  WITH own AS (
    SELECT contribution.dig_run_id, contribution.outcome, contribution.check_ref, contribution.checked_at
    FROM identity.public_contribution AS contribution
    WHERE contribution.owner_ref = p_owner_ref AND p_owner_ref IS NOT NULL AND identity.request_owner_matches(p_owner_ref)
      AND (contribution.dig_run_id = p_run_id OR contribution.parent_run_id = p_run_id OR contribution.root_run_id = p_run_id)
      AND contribution.outcome IN ('REFUSED','ALLOWED')
  ), refused AS (
    SELECT own.dig_run_id, 'CONTRIBUTION'::text AS part, own.checked_at AS at,
      COALESCE((SELECT judged.reason FROM dig_check.verdict AS judged
          WHERE judged.dig_run_id = own.dig_run_id AND judged.verdict = 'REFUSED' AND own.check_ref IS NOT NULL ORDER BY judged.round DESC LIMIT 1),
        (SELECT refusal.reason FROM identity.public_contribution_refusal AS refusal
          WHERE refusal.dig_run_id = own.dig_run_id AND own.check_ref IS NOT NULL)) AS reason,
      (SELECT checked FROM serve.publication_check_record AS checked
        WHERE own.check_ref IS NULL AND checked.run_id = own.dig_run_id AND checked.outcome IN ('BLOCK','UNSURE')
        ORDER BY checked.attempted_at <= own.checked_at DESC, checked.attempted_at DESC LIMIT 1) AS record
    FROM own WHERE own.outcome = 'REFUSED'
    UNION ALL
    SELECT own.dig_run_id, skip.kind, skip.recorded_at, NULL::text,
      (SELECT checked FROM serve.publication_check_record AS checked
        WHERE checked.run_id = own.dig_run_id AND checked.outcome IN ('BLOCK','UNSURE')
        ORDER BY checked.attempted_at <= skip.recorded_at DESC, checked.attempted_at DESC LIMIT 1)
    FROM own
      CROSS JOIN LATERAL (
        SELECT path_update.update_id FROM identity.path_update AS path_update WHERE path_update.run_id = own.dig_run_id
        UNION ALL SELECT answer.update_id FROM identity.main_answer_update AS answer WHERE answer.trigger_run_id = own.dig_run_id
        UNION ALL SELECT answer.update_id FROM identity.public_answer_update AS answer WHERE answer.run_id = own.dig_run_id) AS made
      JOIN identity.public_page_skip AS skip ON skip.source_id = made.update_id AND skip.code = 'REFUSED' AND skip.kind IN ('PATH','MAIN_ANSWER')
    WHERE own.outcome = 'ALLOWED'
  )
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('dig_run_id', refused.dig_run_id, 'part', refused.part, 'reason', refused.reason,
      'outcome', (refused.record).outcome, 'rules', pg_catalog.to_jsonb((refused.record).rules), 'ground', (refused.record).ground)
      ORDER BY refused.at, refused.dig_run_id, refused.part), '[]'::jsonb)
  FROM refused
$$;

-- 7. The helpers no login calls ---------------------------------------------------------------------------------------------------
-- The round a dig is in: 1, then one more for each submission opened.
CREATE OR REPLACE FUNCTION dig_check.current_round(p_run_id uuid) RETURNS smallint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT (1 + (SELECT count(*) FROM dig_check.submission AS sent WHERE sent.dig_run_id = p_run_id AND sent.opened_at IS NOT NULL))::smallint
$$;

-- Whether a refused dig of this owner may take a version for round p_round now: its newest verdict is a refusal of the round before
-- with a proposal, the round before is the one open, its page is public and not hidden, no review took it out, and its deletion has
-- not started (0123's mark of a run whose key is to be destroyed).
CREATE OR REPLACE FUNCTION dig_check.may_take_version(p_dig identity.public_contribution, p_round smallint) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p_dig.outcome = 'REFUSED' AND p_dig.owner_ref IS NOT NULL
    AND dig_check.current_round(p_dig.dig_run_id) = p_round - 1
    AND EXISTS (SELECT 1 FROM dig_check.verdict AS judged WHERE judged.dig_run_id = p_dig.dig_run_id AND judged.round = p_round - 1
      AND judged.verdict = 'REFUSED' AND judged.proposal_ciphertext IS NOT NULL)
    AND identity.web_evidence_run_owner(p_dig.dig_run_id) IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM serve.private_run_key_cleanup_intent AS cleanup WHERE cleanup.run_id = p_dig.dig_run_id)
    AND NOT identity.public_review_dig_out(p_dig.dig_run_id)
    AND NOT identity.public_review_held(p_dig.publication_ref)
    AND core.run_is_published(core.run_of_publication(p_dig.publication_ref), p_dig.publication_ref)
$$;

-- The id of round p_round's first turn: the runner's own (apps/runner/src/path-climb.ts `roundUpdateIdOf`, try 0), so the turn
-- taken here when the round opens is the one the runner writes.
CREATE OR REPLACE FUNCTION dig_check.round_turn_id(p_run_id uuid, p_round smallint) RETURNS uuid
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT (pg_catalog.substr(hex, 1, 8) || '-' || pg_catalog.substr(hex, 9, 4) || '-5' || pg_catalog.substr(hex, 14, 3) || '-'
    || pg_catalog.substr('89ab', (('x' || pg_catalog.substr(hex, 17, 1))::bit(4)::integer & 3) + 1, 1) || pg_catalog.substr(hex, 18, 3) || '-'
    || pg_catalog.substr(hex, 21, 12))::uuid
  FROM (SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('debateai.path-update.v1:' || pg_catalog.lower(p_run_id::text)
    || ':0:attempt-' || (102 + 3 * (p_round - 2))::text, 'UTF8')), 'hex') AS hex) AS seed
$$;

-- A round opens: the contribution goes back to unsettled, and the dig takes its new turn at the end of its path's line in the same
-- transaction, so the earlier round's turn holds nothing from that instant and nobody waits on it. TAKEN, ALREADY or NOT_A_DIG.
CREATE OR REPLACE FUNCTION dig_check.open_round(p_run_id uuid, p_round smallint) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE identity.public_contribution SET outcome = NULL, check_ref = NULL, checked_at = NULL WHERE dig_run_id = p_run_id;
  RETURN dig_check.take_round_turn(dig_check.round_turn_id(p_run_id, p_round), p_run_id, p_round, 0::smallint);
END;
$$;

-- 8. The runner's ---------------------------------------------------------------------------------------------------------------
-- The verdict on the round now open, and the contribution settled with it, in one transaction: ALLOWED, OFFER_CHECKED and NOTHING_NEW
-- settle it ALLOWED, REFUSED settles it REFUSED, each under p_check_ref (0137's settle). A first refusal keeps 0206's reason row as 0206's
-- own settle does; a later round's reason is this table's.
-- What is the database's own fact here, and what the runner's. The database's: the row judged is the dig's own newest step-0 row, written
-- and not FAILED; the path's text that row was written on (stored from the row itself, never from the caller); the round is the one open;
-- OFFER_CHECKED only when the round before refused with an offer, the version sent names no text in its owner's own words, and the row was
-- written on the same text of the path as the row that refusal judged; NOTHING_NEW only in round 1 and only when every pick of the dig is a
-- suggestion as the AI made it and the dig kept no web search, page or extract. The runner's: that an AI read the row and what it
-- answered (ALLOWED, OFFER_CHECKED after the small check's call, REFUSED with its reason, named texts and offer), and the settings version
-- its calls were charged under. RECORDED, ALREADY (a verdict on this round, or the contribution settled already), NOT_CURRENT (another
-- round is open), NOT_NOTHING_NEW, NOT_AS_OFFERED, NOT_FOUND. 22023 DIG_CHECK_INVALID.
CREATE OR REPLACE FUNCTION dig_check.record_verdict(p_run_id uuid, p_round smallint, p_verdict text, p_reason text, p_check_ref uuid,
  p_judged_update_id uuid, p_problem text[], p_proposal jsonb, p_attestation bytea, p_possibly_illegal boolean, p_settings_version bigint) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig identity.public_contribution%ROWTYPE;
  v_row identity.path_update%ROWTYPE;
  v_settled text;
BEGIN
  IF p_run_id IS NULL OR p_round IS NULL OR p_verdict IS NULL OR p_verdict NOT IN ('ALLOWED','REFUSED','NOTHING_NEW','OFFER_CHECKED') OR p_check_ref IS NULL
    OR (p_verdict = 'REFUSED') <> (p_reason IS NOT NULL) OR (p_verdict = 'NOTHING_NEW' AND p_round <> 1)
    OR (p_verdict = 'OFFER_CHECKED' AND p_round < 2)
    OR (p_verdict <> 'NOTHING_NEW' AND p_judged_update_id IS NULL) OR (p_proposal IS NULL) <> (p_attestation IS NULL)
    OR (p_verdict <> 'REFUSED' AND (p_proposal IS NOT NULL OR pg_catalog.cardinality(COALESCE(p_problem, '{}'::text[])) > 0))
    OR (p_reason = 'OFF_TOPIC' AND p_proposal IS NOT NULL) OR p_possibly_illegal IS NULL OR (p_possibly_illegal AND p_reason IS DISTINCT FROM 'CONTENT') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID';
  END IF;
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM dig_check.verdict AS judged WHERE judged.dig_run_id = p_run_id AND judged.round = p_round) OR v_dig.outcome IS NOT NULL THEN
    RETURN 'ALREADY';
  END IF;
  IF dig_check.current_round(p_run_id) <> p_round THEN RETURN 'NOT_CURRENT'; END IF;
  IF p_verdict = 'NOTHING_NEW' AND (NOT EXISTS (SELECT 1 FROM identity.dig_pick_set AS picked WHERE picked.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM identity.dig_pick AS pick WHERE pick.run_id = p_run_id AND pick.author <> 'AI_SUGGESTION')
      OR EXISTS (SELECT 1 FROM identity.web_search AS searched WHERE searched.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM identity.web_page AS page WHERE page.run_id = p_run_id)
      OR EXISTS (SELECT 1 FROM identity.web_extract AS extract WHERE extract.run_id = p_run_id)) THEN
    RETURN 'NOT_NOTHING_NEW';
  END IF;
  IF p_judged_update_id IS NOT NULL THEN
    SELECT judged.* INTO v_row FROM identity.path_update AS judged JOIN identity.path_update_turn AS turn ON turn.update_id = judged.update_id
    WHERE judged.update_id = p_judged_update_id AND judged.run_id = p_run_id AND turn.kind = 'PUBLIC_DIG' AND judged.outcome <> 'FAILED'
      AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS later WHERE later.run_id = turn.run_id AND later.climb_step = 0
        AND later.attempt > turn.attempt);
    IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID'; END IF;
  END IF;
  IF p_verdict = 'OFFER_CHECKED' AND NOT EXISTS (SELECT 1 FROM dig_check.verdict AS refused
      JOIN dig_check.submission AS sent ON sent.dig_run_id = refused.dig_run_id AND sent.round = p_round
      WHERE refused.dig_run_id = p_run_id AND refused.round = p_round - 1 AND refused.verdict = 'REFUSED' AND refused.proposal_ciphertext IS NOT NULL
        AND pg_catalog.cardinality(sent.edited_pointers) = 0 AND sent.opened_at IS NOT NULL
        AND v_row.based_on_kind IS NOT DISTINCT FROM refused.judged_base_kind AND v_row.based_on_id IS NOT DISTINCT FROM refused.judged_base_id) THEN
    RETURN 'NOT_AS_OFFERED';
  END IF;
  INSERT INTO dig_check.verdict (dig_run_id, round, verdict, reason, check_ref, judged_update_id, judged_base_kind, judged_base_id,
    problem_pointers, proposal_ciphertext, proposal_attestation, possibly_illegal, taken_from_round, settings_version)
  VALUES (p_run_id, p_round, p_verdict, p_reason, p_check_ref, p_judged_update_id, v_row.based_on_kind, v_row.based_on_id, COALESCE(p_problem, '{}'::text[]),
    p_proposal, p_attestation, p_possibly_illegal, CASE WHEN p_verdict = 'OFFER_CHECKED' THEN p_round - 1 END, p_settings_version);
  v_settled := identity.settle_public_contribution(p_run_id, CASE WHEN p_verdict = 'REFUSED' THEN 'REFUSED' ELSE 'ALLOWED' END, p_check_ref);
  IF v_settled <> 'RECORDED' THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_CHECK_NOT_SETTLED'; END IF;
  IF p_verdict = 'REFUSED' AND NOT EXISTS (SELECT 1 FROM identity.public_contribution_refusal AS refusal WHERE refusal.dig_run_id = p_run_id) THEN
    INSERT INTO identity.public_contribution_refusal (dig_run_id, reason) VALUES (p_run_id, p_reason);
  END IF;
  RETURN 'RECORDED';
END;
$$;

-- A part's answer for the round now open, kept (RECORDED, or ALREADY when that part's answer is kept), and the kept answers of a round.
-- NOT_CURRENT when the round is not the one open or the contribution is settled.
CREATE OR REPLACE FUNCTION dig_check.record_part_answer(p_run_id uuid, p_round smallint, p_part_key text, p_answer jsonb, p_attestation bytea) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_run_id IS NULL OR p_round IS NULL OR p_part_key IS NULL OR p_answer IS NULL OR p_attestation IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID';
  END IF;
  IF dig_check.current_round(p_run_id) <> p_round OR NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
      WHERE contribution.dig_run_id = p_run_id AND contribution.outcome IS NULL) THEN
    RETURN 'NOT_CURRENT';
  END IF;
  INSERT INTO dig_check.part_answer (dig_run_id, round, part_key, answer_ciphertext, answer_attestation)
  VALUES (p_run_id, p_round, p_part_key, p_answer, p_attestation) ON CONFLICT (dig_run_id, round, part_key) DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'RECORDED' ELSE 'ALREADY' END;
END;
$$;
CREATE OR REPLACE FUNCTION dig_check.read_part_answers(p_run_id uuid, p_round smallint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('part_key', kept.part_key, 'answer', kept.answer_ciphertext) ORDER BY kept.part_key), '[]'::jsonb)
  FROM dig_check.part_answer AS kept WHERE kept.dig_run_id = p_run_id AND kept.round = p_round
$$;

-- Every round of a dig: its verdicts (each with its proposal, sealed) and the versions its owner sent (sealed), oldest first, and whether
-- the check before this step passed it (0147's mark: the API's sweep finishes such a dig with the publication check, as before). The
-- runner's, on the cross-account marker. {verdicts, submissions, old_check_passed}, empty lists when none.
CREATE OR REPLACE FUNCTION dig_check.read_rounds(p_run_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT pg_catalog.jsonb_build_object(
    'verdicts', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('round', judged.round, 'verdict', judged.verdict, 'reason', judged.reason,
        'check_ref', judged.check_ref, 'judged_update_id', judged.judged_update_id, 'judged_base_kind', judged.judged_base_kind,
        'judged_base_id', judged.judged_base_id, 'problem_pointers', pg_catalog.to_jsonb(judged.problem_pointers),
        'proposal', judged.proposal_ciphertext, 'possibly_illegal', judged.possibly_illegal, 'taken_from_round', judged.taken_from_round, 'recorded_at', judged.recorded_at) ORDER BY judged.round)
      FROM dig_check.verdict AS judged WHERE judged.dig_run_id = p_run_id), '[]'::jsonb),
    'submissions', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('round', sent.round, 'content', sent.content_ciphertext,
        'edited_pointers', pg_catalog.to_jsonb(sent.edited_pointers), 'submitted_at', sent.submitted_at, 'opened_at', sent.opened_at) ORDER BY sent.round)
      FROM dig_check.submission AS sent WHERE sent.dig_run_id = p_run_id), '[]'::jsonb),
    'old_check_passed', EXISTS (SELECT 1 FROM identity.public_contribution_check AS passed WHERE passed.dig_run_id = p_run_id))
$$;

-- A new turn for the round now open, at the end of its path's line (the line orders by the time a turn was taken): 0196's
-- identity.take_public_path_turn_attempt for a round. Round r's try t takes attempt 102 + 3 x (r - 2) + t, so a later round or try always
-- has a higher attempt (the line reads a dig's newest turn by its attempt). Try 0 is the round's own, which the round's opening takes
-- (dig_check.open_round); the runner asks again and reads ALREADY. A round whose turn ended FAILED is tried again as a first round is
-- (0196): try t, only once that many attempts were opened on the dig since the round opened.
-- TAKEN, ALREADY, CONFLICT, NOT_LIVE, NOT_A_DIG, NO_ROUND.
CREATE OR REPLACE FUNCTION dig_check.take_round_turn(p_update_id uuid, p_run_id uuid, p_round smallint, p_try smallint) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_owner uuid;
  v_dig identity.public_contribution%ROWTYPE;
  v_turn identity.path_update_turn%ROWTYPE;
  v_attempt smallint;
BEGIN
  IF p_update_id IS NULL OR p_run_id IS NULL OR p_round IS NULL OR p_round NOT BETWEEN 2 AND 9999 OR p_try IS NULL OR p_try NOT BETWEEN 0 AND 2 THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PATH_UPDATE_INVALID';
  END IF;
  v_attempt := (102 + 3 * (p_round - 2) + p_try)::smallint;
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id;
  IF NOT FOUND OR v_dig.position_ref IS NULL THEN RETURN 'NOT_A_DIG'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || LEAST(p_run_id, v_dig.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:dig-model:' || GREATEST(p_run_id, v_dig.parent_run_id)::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:path-rewrite:' || v_dig.parent_run_id::text || ':' || v_dig.position_ref, 0));
  v_owner := identity.web_evidence_run_owner(p_run_id);
  IF v_owner IS NULL THEN RETURN 'NOT_LIVE'; END IF;
  SELECT * INTO v_turn FROM identity.path_update_turn AS turn
  WHERE turn.update_id = p_update_id OR (turn.run_id = p_run_id AND turn.climb_step = 0 AND turn.attempt = v_attempt);
  IF FOUND THEN
    IF v_turn.update_id = p_update_id AND v_turn.run_id = p_run_id AND v_turn.parent_run_id = v_dig.parent_run_id
      AND v_turn.position_ref = v_dig.position_ref AND v_turn.climb_step = 0 AND v_turn.attempt = v_attempt THEN
      RETURN 'ALREADY';
    END IF;
    RETURN 'CONFLICT';
  END IF;
  IF v_dig.owner_ref IS DISTINCT FROM v_owner OR identity.public_review_dig_out(p_run_id) THEN RETURN 'NOT_A_DIG'; END IF;
  IF v_dig.outcome IS NOT NULL OR dig_check.current_round(p_run_id) <> p_round THEN RETURN 'NO_ROUND'; END IF;
  IF p_try > 0 AND ((SELECT count(*) FROM identity.dig_attempt AS opened JOIN dig_check.submission AS sent
        ON sent.dig_run_id = opened.dig_run_id AND sent.round = p_round
      WHERE opened.dig_run_id = p_run_id AND opened.step = 'CONTRIBUTION' AND opened.opened_at > sent.opened_at) < p_try
    OR NOT EXISTS (SELECT 1 FROM identity.path_update AS earlier WHERE earlier.run_id = p_run_id AND earlier.outcome = 'FAILED'
      AND earlier.update_id = (SELECT turn.update_id FROM identity.path_update_turn AS turn
        WHERE turn.run_id = p_run_id AND turn.climb_step = 0 AND turn.attempt = (102 + 3 * (p_round - 2) + p_try - 1)::smallint))) THEN
    RETURN 'NO_ROUND';
  END IF;
  INSERT INTO identity.path_update_turn (update_id, run_id, owner_ref, parent_run_id, position_ref, kind, climb_step, cause_kind, cause_id, attempt)
  VALUES (p_update_id, p_run_id, v_owner, v_dig.parent_run_id, v_dig.position_ref, 'PUBLIC_DIG', 0, 'DIG_SETTLED', NULL, v_attempt);
  RETURN 'TAKEN';
END;
$$;

-- 9. The owner's, on the request login inside their own signed-in request --------------------------------------------------------
-- Each answers only inside p_owner_ref's own signed-in request (0130's context, never true outside a request, for any login).
-- Whether another of the owner's re-checks is open now (opened, its round not judged yet). One opens at a time: the API reads the room in
-- the month before each opens, and a re-check's calls are charged only as they run, so several opened at once could all pass that read.
CREATE OR REPLACE FUNCTION dig_check.other_round_open(p_owner_ref uuid, p_run_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM dig_check.submission AS sent JOIN identity.public_contribution AS contribution ON contribution.dig_run_id = sent.dig_run_id
    WHERE sent.owner_ref = p_owner_ref AND sent.dig_run_id <> p_run_id AND sent.opened_at IS NOT NULL AND contribution.outcome IS NULL
      AND sent.round = dig_check.current_round(sent.dig_run_id))
$$;

-- How many more versions with their own words the owner may send: three of theirs may be refused; after that a version must be the
-- check's offer as it was. A version that takes the offer as it was never counts.
CREATE OR REPLACE FUNCTION dig_check.own_edits_left(p_run_id uuid) RETURNS smallint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT GREATEST(0, 3 - (SELECT count(*) FROM dig_check.submission AS sent JOIN dig_check.verdict AS judged
    ON judged.dig_run_id = sent.dig_run_id AND judged.round = sent.round
    WHERE sent.dig_run_id = p_run_id AND pg_catalog.cardinality(sent.edited_pointers) > 0 AND judged.verdict = 'REFUSED'))::smallint
$$;

-- The owner's own dig's rounds, as dig_check.read_rounds reads them, whether a version may be sent now, how many more of their own
-- words may be, and whether the path moved since the newest refusal (a version is then written again on the newest text); null for anyone else's dig, a dig that is no contribution, and any call outside the owner's own request.
CREATE OR REPLACE FUNCTION dig_check.read_own_rounds(p_owner_ref uuid, p_run_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig identity.public_contribution%ROWTYPE;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RETURN NULL; END IF;
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id AND contribution.owner_ref = p_owner_ref;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN dig_check.read_rounds(p_run_id) || pg_catalog.jsonb_build_object('outcome', v_dig.outcome, 'parent_run_id', v_dig.parent_run_id,
    'round', dig_check.current_round(p_run_id),
    'may_send', dig_check.may_take_version(v_dig, (dig_check.current_round(p_run_id) + 1)::smallint),
    'own_edits_left', dig_check.own_edits_left(p_run_id),
    'path_moved', COALESCE((SELECT front.base_kind IS DISTINCT FROM refused.judged_base_kind OR front.base_id IS DISTINCT FROM refused.judged_base_id
      FROM dig_check.verdict AS refused, identity.path_line_front(v_dig.parent_run_id, v_dig.position_ref, clock_timestamp()) AS front
      WHERE refused.dig_run_id = p_run_id AND refused.verdict = 'REFUSED' ORDER BY refused.round DESC LIMIT 1), true));
END;
$$;

-- The owner's version for the round after their newest refusal. Kept sealed; opened at once when p_open (the API found room in their
-- month for the re-check) and no other of their re-checks is open, the contribution going back to unsettled in the same transaction,
-- else waiting. p_edited names the texts in
-- their own words (none: the offer as it was). OPENED, WAITING, ALREADY (a version for that round is there), NOT_FOUND (not theirs, or
-- not inside their own request), NOT_OPEN (no refusal to answer, or the page is not live), NO_OWN_EDITS_LEFT (three of their own were
-- refused: only the offer as it was may be sent).
CREATE OR REPLACE FUNCTION dig_check.submit(p_owner_ref uuid, p_run_id uuid, p_round smallint, p_content jsonb, p_attestation bytea,
  p_edited text[], p_open boolean) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig identity.public_contribution%ROWTYPE;
  v_open boolean;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL OR p_round IS NULL OR p_round NOT BETWEEN 2 AND 9999 OR p_content IS NULL OR p_attestation IS NULL
    OR p_open IS NULL THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID';
  END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) THEN RETURN 'NOT_FOUND'; END IF;
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id;
  IF NOT FOUND OR v_dig.owner_ref IS DISTINCT FROM p_owner_ref THEN RETURN 'NOT_FOUND'; END IF;
  -- One re-check of an owner's opens at a time, under the owner's own lock, taken before any other.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('dig_check:owner:' || p_owner_ref::text, 0));
  -- The locks in the order the page's own writers and the dig's deletion take them: the public page's (0150's review and copy), then the
  -- dig's private-content lease, which the deletion takes alone and without waiting (0123's prepare, and 0248's for a dig), this in shared
  -- mode and waiting. A deletion that started first has marked the dig by the time this goes on, and the dig takes no version; one that
  -- comes after finds the lease taken, and then the dig is no longer REFUSED.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || v_dig.publication_ref::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('debateai:run-content-lease:v1:' || p_run_id::text, 0));
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id FOR UPDATE;
  IF NOT FOUND OR v_dig.owner_ref IS DISTINCT FROM p_owner_ref THEN RETURN 'NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM dig_check.submission AS sent WHERE sent.dig_run_id = p_run_id AND sent.round = p_round) THEN RETURN 'ALREADY'; END IF;
  IF NOT dig_check.may_take_version(v_dig, p_round) THEN RETURN 'NOT_OPEN'; END IF;
  IF pg_catalog.cardinality(COALESCE(p_edited, '{}'::text[])) > 0 AND dig_check.own_edits_left(p_run_id) = 0 THEN RETURN 'NO_OWN_EDITS_LEFT'; END IF;
  v_open := p_open AND NOT dig_check.other_round_open(p_owner_ref, p_run_id);
  INSERT INTO dig_check.submission (dig_run_id, round, owner_ref, content_ciphertext, content_attestation, edited_pointers, opened_at, opened_xid)
  VALUES (p_run_id, p_round, p_owner_ref, p_content, p_attestation, COALESCE(p_edited, '{}'::text[]),
    CASE WHEN v_open THEN clock_timestamp() END, CASE WHEN v_open THEN pg_catalog.pg_current_xact_id() END);
  IF NOT v_open THEN RETURN 'WAITING'; END IF;
  IF dig_check.open_round(p_run_id, p_round) NOT IN ('TAKEN','ALREADY') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_CHECK_ROUND_NOT_OPENED'; END IF;
  RETURN 'OPENED';
END;
$$;

-- The owner's own waiting version opened, once the API found room in their month for its re-check, inside their own request.
-- OPENED, NOT_WAITING, ANOTHER_OPEN, NOT_FOUND (not theirs), NOT_OPEN (the dig may no longer take it).
CREATE OR REPLACE FUNCTION dig_check.open_own_waiting(p_owner_ref uuid, p_run_id uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_round smallint;
BEGIN
  IF p_owner_ref IS NULL OR p_run_id IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID'; END IF;
  IF NOT COALESCE(rls.context_owner_ref() = p_owner_ref, false) OR NOT EXISTS (SELECT 1 FROM identity.public_contribution AS contribution
      WHERE contribution.dig_run_id = p_run_id AND contribution.owner_ref = p_owner_ref) THEN
    RETURN 'NOT_FOUND';
  END IF;
  SELECT sent.round INTO v_round FROM dig_check.submission AS sent WHERE sent.dig_run_id = p_run_id AND sent.opened_at IS NULL AND sent.owner_ref = p_owner_ref
  ORDER BY sent.round DESC LIMIT 1;
  IF NOT FOUND THEN RETURN 'NOT_WAITING'; END IF;
  RETURN dig_check.open_waiting(p_run_id, v_round);
END;
$$;

-- Opens a waiting version, as dig_check.submit opens one; no login's, only dig_check.open_own_waiting's. OPENED, NOT_WAITING (opened, or
-- none), ANOTHER_OPEN (another of the owner's re-checks is open: it waits on), NOT_OPEN (the dig may no longer take it: it stays private,
-- and the page says it can no longer be sent).
CREATE OR REPLACE FUNCTION dig_check.open_waiting(p_run_id uuid, p_round smallint) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v_dig identity.public_contribution%ROWTYPE;
  v_sent dig_check.submission%ROWTYPE;
BEGIN
  IF p_run_id IS NULL OR p_round IS NULL THEN RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID'; END IF;
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id;
  IF NOT FOUND THEN RETURN 'NOT_WAITING'; END IF;
  -- The same order as dig_check.submit: the owner's lock, the page's, then the dig's content lease.
  IF v_dig.owner_ref IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('dig_check:owner:' || v_dig.owner_ref::text, 0));
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || v_dig.publication_ref::text, 0));
  PERFORM pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended('debateai:run-content-lease:v1:' || p_run_id::text, 0));
  SELECT * INTO v_dig FROM identity.public_contribution AS contribution WHERE contribution.dig_run_id = p_run_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'NOT_WAITING'; END IF;
  SELECT * INTO v_sent FROM dig_check.submission AS sent WHERE sent.dig_run_id = p_run_id AND sent.round = p_round FOR UPDATE;
  IF NOT FOUND OR v_sent.opened_at IS NOT NULL THEN RETURN 'NOT_WAITING'; END IF;
  IF v_sent.owner_ref IS DISTINCT FROM v_dig.owner_ref OR NOT dig_check.may_take_version(v_dig, p_round) THEN RETURN 'NOT_OPEN'; END IF;
  IF dig_check.other_round_open(v_sent.owner_ref, p_run_id) THEN RETURN 'ANOTHER_OPEN'; END IF;
  UPDATE dig_check.submission SET opened_at = clock_timestamp(), opened_xid = pg_catalog.pg_current_xact_id()
  WHERE dig_run_id = p_run_id AND round = p_round;
  IF dig_check.open_round(p_run_id, p_round) NOT IN ('TAKEN','ALREADY') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='DIG_CHECK_ROUND_NOT_OPENED'; END IF;
  RETURN 'OPENED';
END;
$$;

-- 10. The API's sweep, on the cross-account marker ----------------------------------------------------------------------------------
-- Which of these digs were allowed with nothing new to check (their first round's verdict NOTHING_NEW, and no later round).
CREATE OR REPLACE FUNCTION dig_check.read_nothing_new(p_run_ids uuid[]) RETURNS uuid[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT judged.dig_run_id), '{}'::uuid[]) FROM dig_check.verdict AS judged
  WHERE judged.dig_run_id = ANY(COALESCE(p_run_ids, '{}'::uuid[])) AND judged.round = 1 AND judged.verdict = 'NOTHING_NEW'
    AND pg_catalog.cardinality(p_run_ids) <= 200
$$;

-- A text of a NOTHING_NEW dig copied to the page with no check: a path its climb rewrote (a step above its own) or the main answer it
-- updated, each the dig's own. RECORDED, ALREADY, NOT_NOTHING_NEW (the dig was checked, or the text is not one of the dig's: nothing is
-- recorded, and the caller checks it).
CREATE OR REPLACE FUNCTION dig_check.record_page_unchecked(p_source_id uuid, p_dig_run_id uuid, p_kind text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF p_source_id IS NULL OR p_dig_run_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('PATH','MAIN_ANSWER') THEN
    RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='DIG_CHECK_INVALID';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM dig_check.verdict AS judged WHERE judged.dig_run_id = p_dig_run_id AND judged.round = 1 AND judged.verdict = 'NOTHING_NEW')
    OR (p_kind = 'PATH' AND NOT EXISTS (SELECT 1 FROM identity.path_update_turn AS turn WHERE turn.update_id = p_source_id
      AND turn.run_id = p_dig_run_id AND turn.climb_step > 0))
    OR (p_kind = 'MAIN_ANSWER' AND NOT EXISTS (SELECT 1 FROM identity.main_answer_update AS answer WHERE answer.update_id = p_source_id
      AND answer.trigger_run_id = p_dig_run_id)) THEN
    RETURN 'NOT_NOTHING_NEW';
  END IF;
  INSERT INTO dig_check.page_unchecked (source_id, dig_run_id, kind, basis) VALUES (p_source_id, p_dig_run_id, p_kind, 'NOTHING_NEW')
  ON CONFLICT (source_id) DO NOTHING;
  RETURN CASE WHEN FOUND THEN 'RECORDED' ELSE 'ALREADY' END;
END;
$$;

-- 11. One owner, then the grants -----------------------------------------------------------------------------------------------------
-- The tables and the functions are the owner's of 0137's contributions, who owns 0137's settle and 0138's and 0147's lines, as 0206's
-- refusal table and settle are: every row these functions read or write is that owner's, and so is every function that reads a line.
-- The schema stays the migration executor's, as 0247's is; that owner may use it.
DO $one_check_owner$
DECLARE
  v_owner name;
  v_name text;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(c.relowner) INTO STRICT v_owner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_contribution'::regclass;
  EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA dig_check TO %I', v_owner);
  FOREACH v_name IN ARRAY ARRAY['dig_check.verdict', 'dig_check.submission', 'dig_check.part_answer', 'dig_check.page_unchecked'] LOOP
    EXECUTE pg_catalog.format('ALTER TABLE %s OWNER TO %I', v_name, v_owner);
  END LOOP;
  FOREACH v_name IN ARRAY ARRAY['dig_check.guard_record()', 'dig_check.current_round(uuid)', 'dig_check.may_take_version(identity.public_contribution,smallint)',
    'dig_check.round_turn_id(uuid,smallint)', 'dig_check.open_round(uuid,smallint)',
    'dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)', 'dig_check.read_rounds(uuid)',
    'dig_check.take_round_turn(uuid,uuid,smallint,smallint)', 'dig_check.read_own_rounds(uuid,uuid)', 'dig_check.submit(uuid,uuid,smallint,jsonb,bytea,text[],boolean)',
    'dig_check.open_own_waiting(uuid,uuid)', 'dig_check.open_waiting(uuid,smallint)', 'dig_check.read_nothing_new(uuid[])',
    'dig_check.record_page_unchecked(uuid,uuid,text)', 'dig_check.record_part_answer(uuid,smallint,text,jsonb,bytea)', 'dig_check.read_part_answers(uuid,smallint)', 'dig_check.own_edits_left(uuid)', 'dig_check.forget_owner()', 'dig_check.other_round_open(uuid,uuid)', 'dig_check.close_unwritten_round()'] LOOP
    EXECUTE pg_catalog.format('ALTER FUNCTION %s OWNER TO %I', v_name, v_owner);
  END LOOP;
END
$one_check_owner$;

-- Grants.
-- The tables are no login's. The helpers, the guard and the triggers are no login's: the definers call them as their owner. The runner's
-- seven and the API sweep's two are the cross-account marker's; the owner's three are the API's billing role's, asked on the request
-- login, and each answers only inside the owner's own signed-in request.
REVOKE ALL ON dig_check.verdict, dig_check.submission, dig_check.part_answer, dig_check.page_unchecked
  FROM PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_rls_all_accounts;
REVOKE ALL ON FUNCTION dig_check.guard_record(), dig_check.current_round(uuid), dig_check.may_take_version(identity.public_contribution,smallint),
  dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint), dig_check.read_rounds(uuid),
  dig_check.take_round_turn(uuid,uuid,smallint,smallint), dig_check.read_own_rounds(uuid,uuid), dig_check.submit(uuid,uuid,smallint,jsonb,bytea,text[],boolean),
  dig_check.open_waiting(uuid,smallint), dig_check.read_nothing_new(uuid[]),
  dig_check.record_page_unchecked(uuid,uuid,text), dig_check.record_part_answer(uuid,smallint,text,jsonb,bytea), dig_check.read_part_answers(uuid,smallint),
  dig_check.open_own_waiting(uuid,uuid), dig_check.round_turn_id(uuid,smallint),
  dig_check.open_round(uuid,smallint), dig_check.own_edits_left(uuid), dig_check.forget_owner(),
  dig_check.other_round_open(uuid,uuid), dig_check.close_unwritten_round() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION dig_check.read_rounds(uuid) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION dig_check.take_round_turn(uuid,uuid,smallint,smallint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION dig_check.read_nothing_new(uuid[]) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION dig_check.record_page_unchecked(uuid,uuid,text) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION dig_check.record_part_answer(uuid,smallint,text,jsonb,bytea) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION dig_check.read_part_answers(uuid,smallint) TO debateai_rls_all_accounts;
GRANT EXECUTE ON FUNCTION dig_check.read_own_rounds(uuid,uuid) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION dig_check.submit(uuid,uuid,smallint,jsonb,bytea,text[],boolean) TO debateai_billing_runtime;
GRANT EXECUTE ON FUNCTION dig_check.open_own_waiting(uuid,uuid) TO debateai_billing_runtime;

-- 12. What this step promises, checked when it applies --------------------------------------------------------------------------------
-- The schema is the migration executor's; its tables and functions share one owner, the owner of 0137's contributions, who may use the
-- schema and read and write what the definers touch; each definer has the pinned path. Of them, the cross-account marker may run the
-- runner's seven and the sweep's two, and the API's billing role the owner's three; no other login, the request roles, the erasure login,
-- the replay login and the export worker included, may run any, so no other login's count of the functions it may run moves.
DO $one_check_with_a_proposed_version$
DECLARE
  v_owner oid := (SELECT c.relowner FROM pg_catalog.pg_class AS c WHERE c.oid = 'identity.public_contribution'::regclass);
  v_executor oid := (SELECT role.oid FROM pg_catalog.pg_roles AS role WHERE role.rolname = current_user);
  v_runner text[] := ARRAY['dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)', 'dig_check.read_rounds(uuid)',
    'dig_check.take_round_turn(uuid,uuid,smallint,smallint)', 'dig_check.read_nothing_new(uuid[])', 'dig_check.record_page_unchecked(uuid,uuid,text)',
    'dig_check.record_part_answer(uuid,smallint,text,jsonb,bytea)', 'dig_check.read_part_answers(uuid,smallint)'];
  v_owners text[] := ARRAY['dig_check.read_own_rounds(uuid,uuid)', 'dig_check.submit(uuid,uuid,smallint,jsonb,bytea,text[],boolean)',
    'dig_check.open_own_waiting(uuid,uuid)'];
  v_helpers text[] := ARRAY['dig_check.current_round(uuid)', 'dig_check.may_take_version(identity.public_contribution,smallint)',
    'dig_check.round_turn_id(uuid,smallint)', 'dig_check.open_round(uuid,smallint)', 'dig_check.open_waiting(uuid,smallint)',
    'dig_check.own_edits_left(uuid)', 'dig_check.forget_owner()', 'dig_check.other_round_open(uuid,uuid)', 'dig_check.close_unwritten_round()'];
  v_signature text;
  v_role text;
BEGIN
  IF (SELECT namespace.nspowner FROM pg_catalog.pg_namespace AS namespace WHERE namespace.oid = pg_catalog.to_regnamespace('dig_check')) <> v_executor
    OR NOT has_schema_privilege(v_owner, pg_catalog.to_regnamespace('dig_check'), 'USAGE')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_class AS c WHERE c.relnamespace = pg_catalog.to_regnamespace('dig_check') AND c.relkind = 'r' AND c.relowner <> v_owner)
    OR NOT has_table_privilege(v_owner, 'identity.dig_attempt', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.dig_pick_set', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.dig_pick', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.web_search', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.web_page', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.web_extract', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.main_answer_update', 'SELECT')
    OR NOT has_function_privilege(v_owner, 'rls.context_owner_ref()', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.path_line_front(uuid,text,timestamptz)', 'EXECUTE')
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS fired WHERE fired.tgrelid = 'identity.public_contribution'::regclass
      AND fired.tgname = 'dig_check_forget_owner' AND fired.tgfoid = 'dig_check.forget_owner()'::regprocedure)
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger AS fired WHERE fired.tgrelid = 'identity.public_contribution'::regclass
      AND fired.tgname = 'dig_check_close_unwritten_round' AND fired.tgfoid = 'dig_check.close_unwritten_round()'::regprocedure)
    OR NOT has_table_privilege(v_owner, 'identity.path_update', 'INSERT')
    OR NOT has_function_privilege(v_owner, 'core.run_private_content_is_live(uuid)', 'EXECUTE')
    -- 0206's reader, restated here, keeps 0206's owner (the owner of 0206's page readers), which may read the verdicts it now reads.
    OR (SELECT procedure.proowner FROM pg_catalog.pg_proc AS procedure WHERE procedure.oid = 'identity.read_own_dig_refusals(uuid,uuid)'::regprocedure)
      IS DISTINCT FROM (SELECT procedure.proowner FROM pg_catalog.pg_proc AS procedure WHERE procedure.oid = 'identity.read_public_debate_reports(uuid)'::regprocedure)
    OR NOT has_table_privilege((SELECT procedure.proowner FROM pg_catalog.pg_proc AS procedure
      WHERE procedure.oid = 'identity.read_own_dig_refusals(uuid,uuid)'::regprocedure), 'dig_check.verdict', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'serve.private_run_key_cleanup_intent', 'SELECT')
    OR NOT has_table_privilege(v_executor, 'dig_check.submission', 'SELECT')
    OR NOT has_function_privilege(v_owner, 'core.run_is_published(uuid,uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'core.run_of_publication(uuid)', 'EXECUTE')
    OR has_schema_privilege('debateai_runtime', pg_catalog.to_regnamespace('dig_check'), 'USAGE')
    OR has_schema_privilege('debateai_erasure_runtime', pg_catalog.to_regnamespace('dig_check'), 'USAGE')
    OR NOT has_schema_privilege('debateai_rls_all_accounts', pg_catalog.to_regnamespace('dig_check'), 'USAGE')
    OR NOT has_schema_privilege('debateai_billing_runtime', pg_catalog.to_regnamespace('dig_check'), 'USAGE')
    OR NOT has_table_privilege(v_owner, 'identity.public_contribution', 'SELECT,UPDATE')
    OR NOT has_table_privilege(v_owner, 'identity.public_contribution_refusal', 'SELECT,INSERT')
    OR NOT has_table_privilege(v_owner, 'identity.path_update_turn', 'SELECT,INSERT')
    OR NOT has_table_privilege(v_owner, 'identity.path_update', 'SELECT')
    OR NOT has_table_privilege(v_owner, 'identity.public_contribution_check', 'SELECT')
    OR NOT has_function_privilege(v_owner, 'identity.settle_public_contribution(uuid,text,uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.request_owner_matches(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.web_evidence_run_owner(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.public_review_dig_out(uuid)', 'EXECUTE')
    OR NOT has_function_privilege(v_owner, 'identity.public_review_held(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='ONE_CHECK_0250_DRIFT';
  END IF;
  FOREACH v_signature IN ARRAY v_runner || v_owners || v_helpers LOOP
    IF pg_catalog.to_regprocedure(v_signature) IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc AS procedure
        WHERE procedure.oid = pg_catalog.to_regprocedure(v_signature) AND procedure.proowner = v_owner AND procedure.prosecdef
          AND procedure.proconfig = ARRAY['search_path=pg_catalog, pg_temp']) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='ONE_CHECK_0250_DRIFT';
    END IF;
    FOREACH v_role IN ARRAY ARRAY['public', 'debateai_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime', 'debateai_replay',
      'debateai_data_export_worker'] LOOP
      IF has_function_privilege(v_role, v_signature, 'EXECUTE') THEN RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='ONE_CHECK_0250_DRIFT'; END IF;
    END LOOP;
    IF has_function_privilege('debateai_rls_all_accounts', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_runner))
      OR has_function_privilege('debateai_billing_runtime', v_signature, 'EXECUTE') IS DISTINCT FROM (v_signature = ANY(v_owners)) THEN
      RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='ONE_CHECK_0250_DRIFT';
    END IF;
  END LOOP;
  FOREACH v_signature IN ARRAY ARRAY['dig_check.verdict', 'dig_check.submission', 'dig_check.part_answer', 'dig_check.page_unchecked'] LOOP
    FOREACH v_role IN ARRAY ARRAY['debateai_runtime', 'debateai_billing_runtime', 'debateai_authorization_runtime', 'debateai_erasure_runtime',
      'debateai_replay', 'debateai_data_export_worker', 'debateai_rls_all_accounts'] LOOP
      IF has_table_privilege(v_role, v_signature, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') THEN
        RAISE EXCEPTION USING ERRCODE='55000', MESSAGE='ONE_CHECK_0250_DRIFT';
      END IF;
    END LOOP;
  END LOOP;
END $one_check_with_a_proposed_version$;
