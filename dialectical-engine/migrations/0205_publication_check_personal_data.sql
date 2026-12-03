-- 0205 · The publication check's record holds a refusal for personal details (migrations/lineage/README.md "The publication
-- check's record holds a refusal for personal details (0205)").
--
-- Plain words. Before anything goes public, the publication check judges its text (0081's serve.publication_check_record holds
-- one content-free row per attempt). Until now it judged by two rules, 1 and 2 of the content rule, a refusal had one of two
-- grounds, TERMS or TERMS_AND_POSSIBLY_ILLEGAL, and only a BLOCK named rules. It now has a rule of its own, the personal-details
-- rule: personal details of a private person never go public. The record names it by the code 3. A BLOCK or an UNSURE refused
-- or doubted under that rule alone has the ground PERSONAL_DATA, and an UNSURE now names the rules it was unsure about. Before any AI
-- call, a detector reads what the person typed (the question, their own paths); when it finds a personal identifier (an email
-- address, a mobile number, an IBAN, a card, a personal numeric code, an identity document's number), the text is refused at once
-- under that rule: no judge is asked, so the row names no judge and counts no call.
-- 0081 and 0082 refuse such a row, so this step widens six of the table's CHECKs, by name, and nothing else:
--   publication_check_record_rules_check           rules may name 3 as well as 1 and 2, on a BLOCK or an UNSURE
--   publication_check_record_ground_check          the ground may be PERSONAL_DATA, only on a BLOCK or an UNSURE whose rules
--                                                  are {3} (a doubt that named no rule beside it keeps a Terms ground)
--   publication_check_record_provider_check        no judge named: when none is configured (as before), or for the detector's
--   publication_check_record_model_check           refusal (a PERSONAL_DATA BLOCK with no call)
--   publication_check_record_count_outcome_check   no call: UNAVAILABLE (as before), or the detector's refusal, which names no
--                                                  judge
--   publication_check_record_distinct_check        rule 3 at most once, as 1 and 2
-- Each is the same name on the same table, added NOT VALID: the rows already there were written under the narrower rule, which
-- every one of them meets, so nothing is scanned. Every row the release before writes (rules 1 and 2, its two grounds, a judge
-- named and at least one call unless UNAVAILABLE) meets every widened CHECK.
--
-- A report's check is recorded apart, in 0149's identity.public_report_check, which holds no CHECK on its rules or ground: it
-- takes rule 3 and the new ground as it is.
--
-- n1 (side-by-side spec §5, the database rule):
-- n1: expand
--   expand          each of the six CHECKs is dropped and added again, wider, under its own name and NOT VALID: every row the
--                   release before writes still passes, and what it reads of the table (0189's identity.read_free_debate_refused_by_check
--                   reads the outcome only; the main-site runbook's AICHECK counts outcome and cause) reads a new row as any other.
-- n1: keeps-verifier
--   keeps-verifier  no billing relation or billing function, so lineage/verify-effective-capabilities-130.sql stays in force.
--
-- Replay-safe in the repository's form: each CHECK is dropped if it exists and added again with the same name.

-- n1: reviewed widens 0081's rule list by 3 and lets an UNSURE name rules; every row the release before writes names 1 or 2 on a BLOCK only
ALTER TABLE serve.publication_check_record DROP CONSTRAINT IF EXISTS publication_check_record_rules_check;
ALTER TABLE serve.publication_check_record ADD CONSTRAINT publication_check_record_rules_check CHECK (
  rules <@ ARRAY[1,2,3]::smallint[] AND (outcome IN ('BLOCK','UNSURE') OR cardinality(rules)=0)
) NOT VALID;
-- n1: reviewed widens 0081's grounds by PERSONAL_DATA, which only a BLOCK or UNSURE whose rules are {3} takes; the release before writes neither
ALTER TABLE serve.publication_check_record DROP CONSTRAINT IF EXISTS publication_check_record_ground_check;
ALTER TABLE serve.publication_check_record ADD CONSTRAINT publication_check_record_ground_check CHECK (
  (outcome IN ('BLOCK','UNSURE')) = (ground IS NOT NULL)
  AND (ground IS NULL OR ground IN ('TERMS','TERMS_AND_POSSIBLY_ILLEGAL','PERSONAL_DATA'))
  AND (outcome='BLOCK' OR ground IS DISTINCT FROM 'TERMS_AND_POSSIBLY_ILLEGAL')
  AND (ground IS DISTINCT FROM 'PERSONAL_DATA' OR (outcome IN ('BLOCK','UNSURE') AND rules = ARRAY[3]::smallint[]))
) NOT VALID;
-- n1: reviewed widens 0081's judge rule by the detector's refusal; every row the release before writes names a judge or is JUDGE_NOT_CONFIGURED
ALTER TABLE serve.publication_check_record DROP CONSTRAINT IF EXISTS publication_check_record_provider_check;
ALTER TABLE serve.publication_check_record ADD CONSTRAINT publication_check_record_provider_check CHECK (
  (judge_provider_ref IS NOT NULL OR failure_cause IS NOT DISTINCT FROM 'JUDGE_NOT_CONFIGURED'
    OR (judge_call_count = 0 AND ground IS NOT DISTINCT FROM 'PERSONAL_DATA'))
  AND (judge_provider_ref IS NULL OR (
    length(judge_provider_ref) BETWEEN 1 AND 256
    AND judge_provider_ref = btrim(judge_provider_ref, E' \t\n\r\f\x0B')
  ))
) NOT VALID;
-- n1: reviewed widens 0081's model rule by the detector's refusal; every row the release before writes names a model or is JUDGE_NOT_CONFIGURED
ALTER TABLE serve.publication_check_record DROP CONSTRAINT IF EXISTS publication_check_record_model_check;
ALTER TABLE serve.publication_check_record ADD CONSTRAINT publication_check_record_model_check CHECK (
  (judge_model_id IS NOT NULL OR failure_cause IS NOT DISTINCT FROM 'JUDGE_NOT_CONFIGURED'
    OR (judge_call_count = 0 AND ground IS NOT DISTINCT FROM 'PERSONAL_DATA'))
  AND (judge_model_id IS NULL OR (
    length(judge_model_id) BETWEEN 1 AND 256
    AND judge_model_id = btrim(judge_model_id, E' \t\n\r\f\x0B')
  ))
) NOT VALID;
-- n1: reviewed widens 0082's call count rule by the detector's refusal; every row the release before writes made a call unless UNAVAILABLE
ALTER TABLE serve.publication_check_record DROP CONSTRAINT IF EXISTS publication_check_record_count_outcome_check;
ALTER TABLE serve.publication_check_record ADD CONSTRAINT publication_check_record_count_outcome_check CHECK (
  outcome = 'UNAVAILABLE' OR judge_call_count >= 1
  OR (outcome = 'BLOCK' AND ground IS NOT DISTINCT FROM 'PERSONAL_DATA' AND judge_provider_ref IS NULL AND judge_model_id IS NULL)
) NOT VALID;
-- n1: reviewed adds rule 3 to 0082's at-most-once rule; every row the release before writes names 1 and 2 at most once and never 3
ALTER TABLE serve.publication_check_record DROP CONSTRAINT IF EXISTS publication_check_record_distinct_check;
ALTER TABLE serve.publication_check_record ADD CONSTRAINT publication_check_record_distinct_check CHECK (
  cardinality(array_positions(rules, 1::smallint)) <= 1
  AND cardinality(array_positions(rules, 2::smallint)) <= 1
  AND cardinality(array_positions(rules, 3::smallint)) <= 1
  AND cardinality(array_positions(part_kinds, 'QUESTION')) <= 1
  AND cardinality(array_positions(part_kinds, 'SUMMARY')) <= 1
  AND cardinality(array_positions(part_kinds, 'ARGUMENTS')) <= 1
  AND cardinality(array_positions(part_kinds, 'REVIEWS')) <= 1
  AND cardinality(array_positions(part_kinds, 'STORY')) <= 1
) NOT VALID;
