-- Validate in a separate transaction so regular workbook saves can continue.
set local lock_timeout = '5s';
alter table public.digital_workbook_responses
  validate constraint digital_workbook_responses_answers_check;
