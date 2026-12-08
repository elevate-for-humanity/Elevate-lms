-- Older turns retain a null surface. New unified-engine turns record their source.
alter table public.ai_conversation_memory
  add column if not exists paris_surface text
  check (paris_surface in ('portal', 'admissions', 'devstudio-repair'));
