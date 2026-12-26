-- PARIS owner priority designation (Elizabeth Greene, Dec 25, 2026).
--
-- Her design directive, verbatim: "There needs something to be put in
-- place [so] it finishes priority first." A repair the owner designates
-- as priority is selected by the PARIS tick FIRST, ahead of the general
-- backlog, and driven to completion before the backlog resumes.
--
-- The marker lives on the repair record itself:
--   * priority — the designation flag the tick's dispatch ordering
--     honors (lib/ai/runtime/repair-backlog-disposition.mjs
--     dispatchOrder: priority rows first, then the existing order).
--   * priority_designation — the recorded owner act: who designated
--     it, when, and under what instruction. Written only through the
--     system's own admin path (Dev Studio engineering route PATCH) or
--     by the platform acting on the owner's recorded order; never by
--     the repair engine itself.
--
-- Default false keeps every existing row's behavior unchanged.

alter table public.paris_code_repairs
  add column if not exists priority boolean not null default false;

alter table public.paris_code_repairs
  add column if not exists priority_designation text;
