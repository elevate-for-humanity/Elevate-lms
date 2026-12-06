-- Safe review metadata only. No existing application is reclassified or deleted.
alter table public.applications add column duplicate_of_application_id uuid references public.applications(id);
create index applications_duplicate_of_idx on public.applications(duplicate_of_application_id) where duplicate_of_application_id is not null;
