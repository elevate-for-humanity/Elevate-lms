-- 20261221142756_upgrade_icbp_readiness_for_all_learners: record of the migration applied to production
-- under this version, reconstructed from the production migration
-- ledger (supabase_migrations.schema_migrations) on 2026-12-28 during
-- the ledger-reconciliation program.
--
-- Why this file exists: this version was applied directly to the
-- production project during the Jul-Dec 2026 direct-apply period and
-- no file existed in supabase/migrations, which the Supabase preview
-- check reports as "Remote migration versions not found in local
-- migrations directory." The statements below reproduce, in order,
-- the ledger's own recorded statements for this version (a
-- terminating semicolon is added where the ledger record omits one).
-- This file is a record, in the convention of the Dec-28 record
-- migrations (e.g. 20261228190000_record_can_access_lesson_function.sql).
-- It is not part of the reviewed release set, and applying it to
-- production changes nothing there: the version is already applied.

DO $$
DECLARE v_count integer; v_questions integer;
BEGIN
  SELECT count(*), max(jsonb_array_length(coalesce(l.quiz_questions,'[]'::jsonb)))
    INTO v_count, v_questions
  FROM public.course_lessons l
  JOIN public.courses c ON c.id=l.course_id
  WHERE c.slug='intuit-bookkeeping-professional'
    AND c.status='published' AND c.is_active=true
    AND l.slug='icbp-cumulative-final';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Expected one active published ICBP final, found %', v_count;
  END IF;
  IF v_questions = 25 THEN
    UPDATE public.course_lessons l
    SET quiz_questions = l.quiz_questions || '[{"id":"final-26","domain":"1","objectiveIds":["1.3.3"],"question":"At month end, $600 of wages have been earned by employees but will be paid next month. Which adjusting entry is required?","options":["Debit Cash; credit Wages Revenue","Debit Wages Payable; credit Wages Expense","No entry until cash is paid","Debit Wages Expense; credit Wages Payable"],"correctAnswer":3,"explanation":"Accrual accounting recognizes the current-period wage expense and the unpaid liability before cash is paid."},{"id":"final-27","domain":"2","objectiveIds":["2.2.2"],"question":"Beginning inventory is $4,200, purchases are $9,800, and ending inventory is $3,500. What is cost of goods sold?","options":["$10,500","$17,500","$6,300","$14,000"],"correctAnswer":0,"explanation":"Cost of goods sold equals beginning inventory plus purchases minus ending inventory: $4,200 + $9,800 − $3,500 = $10,500."},{"id":"final-28","domain":"4","objectiveIds":["4.2.3"],"question":"The bank deducted a $120 customer NSF payment that remains recorded as cash in the ledger. What book-side correction is needed?","options":["Increase Cash and Accounts Receivable","Reduce Cash and restore Accounts Receivable","Reduce Cash and record Sales Revenue","Adjust only the bank side"],"correctAnswer":1,"explanation":"The books must reduce cash and restore the customer receivable because the collection did not clear."},{"id":"final-29","domain":"3","objectiveIds":["3.3.2"],"question":"Beginning retained earnings are $28,000, net income is $7,500, and dividends are $2,000. What are ending retained earnings?","options":["$22,500","$37,500","$33,500","$30,000"],"correctAnswer":2,"explanation":"Ending retained earnings equal beginning retained earnings plus net income minus dividends: $33,500."},{"id":"final-30","domain":"4","objectiveIds":["4.3.4"],"question":"Current assets are $18,000 and current liabilities are $12,000. What is the current ratio?","options":["0.67","$6,000","30,000","1.5"],"correctAnswer":3,"explanation":"The current ratio is current assets divided by current liabilities: $18,000 ÷ $12,000 = 1.5."}]'::jsonb,
        passing_score = 80,
        title = '50-Minute Cumulative Bookkeeping Readiness Exam',
        content_json = coalesce(l.content_json,'{}'::jsonb)
          || jsonb_build_object('assessmentRole','cumulative-final','appliesToAllLearners',true,'readinessPolicy','{"durationMinutes":50,"passingScore":80,"questionCount":30,"attemptsBeforeReview":2,"requireAllDomainsComplete":true,"requireCapstoneApproval":true,"randomizeQuestions":true,"randomizeOptions":true,"appliesToAllLearners":true,"preserveExistingProgress":true,"readinessRule":"Score at least 80% within 50 minutes after completing all four domains and receiving capstone approval.","weakAreaReview":["debits and credits","adjusting entries","bank reconciliation","inventory and cost of goods sold","liabilities and equity","financial statement analysis"]}'::jsonb),
        updated_at = now()
    FROM public.courses c
    WHERE c.id=l.course_id AND c.slug='intuit-bookkeeping-professional'
      AND c.status='published' AND c.is_active=true
      AND l.slug='icbp-cumulative-final';
  ELSIF v_questions = 30 THEN
    UPDATE public.course_lessons l
    SET passing_score = 80,
        title = '50-Minute Cumulative Bookkeeping Readiness Exam',
        content_json = coalesce(l.content_json,'{}'::jsonb)
          || jsonb_build_object('assessmentRole','cumulative-final','appliesToAllLearners',true,'readinessPolicy','{"durationMinutes":50,"passingScore":80,"questionCount":30,"attemptsBeforeReview":2,"requireAllDomainsComplete":true,"requireCapstoneApproval":true,"randomizeQuestions":true,"randomizeOptions":true,"appliesToAllLearners":true,"preserveExistingProgress":true,"readinessRule":"Score at least 80% within 50 minutes after completing all four domains and receiving capstone approval.","weakAreaReview":["debits and credits","adjusting entries","bank reconciliation","inventory and cost of goods sold","liabilities and equity","financial statement analysis"]}'::jsonb),
        updated_at = now()
    FROM public.courses c
    WHERE c.id=l.course_id AND c.slug='intuit-bookkeeping-professional'
      AND c.status='published' AND c.is_active=true
      AND l.slug='icbp-cumulative-final';
  ELSE
    RAISE EXCEPTION 'Unexpected ICBP final question count: %', v_questions;
  END IF;
END $$;
