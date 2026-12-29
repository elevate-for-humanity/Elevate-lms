-- 20260818211322_connect_blog_to_social_draft_queue: record of the migration applied to production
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

create or replace function public.sync_blog_post_to_social_drafts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  account record;
  caption text;
begin
  if coalesce(new.published, false) is not true or coalesce(new.share_to_social, false) is not true then
    return new;
  end if;

  caption := coalesce(
    nullif(new.social_post_caption, ''),
    trim(new.title || case when nullif(new.excerpt, '') is not null then E'\n\n' || new.excerpt else '' end || E'\n\nhttps://www.elevateforhumanity.org/blog/' || new.slug)
  );

  for account in
    select distinct sma.platform
    from public.social_media_accounts sma
    where coalesce(sma.is_active, true) = true
  loop
    if not exists (
      select 1
      from public.social_media_posts smp
      where smp.blog_post_id = new.id
        and smp.platform = account.platform
        and coalesce(smp.status, 'draft') in ('draft', 'queued', 'scheduled')
    ) then
      insert into public.social_media_posts (
        platform,
        post_type,
        title,
        content,
        media_url,
        blog_post_id,
        status
      ) values (
        account.platform,
        'blog',
        new.title,
        caption,
        coalesce(new.image, new.featured_image),
        new.id,
        'draft'
      );
    end if;
  end loop;

  return new;
end;
$$;

drop trigger if exists trg_blog_post_social_drafts on public.blog_posts;
create trigger trg_blog_post_social_drafts
after insert or update of published, share_to_social, title, excerpt, slug, social_post_caption, image, featured_image
on public.blog_posts
for each row
execute function public.sync_blog_post_to_social_drafts();

insert into public.social_media_posts (
  platform,
  post_type,
  title,
  content,
  media_url,
  blog_post_id,
  status
)
select
  sma.platform,
  'blog',
  bp.title,
  coalesce(
    nullif(bp.social_post_caption, ''),
    trim(bp.title || case when nullif(bp.excerpt, '') is not null then E'\n\n' || bp.excerpt else '' end || E'\n\nhttps://www.elevateforhumanity.org/blog/' || bp.slug)
  ),
  coalesce(bp.image, bp.featured_image),
  bp.id,
  'draft'
from public.blog_posts bp
cross join (
  select distinct platform
  from public.social_media_accounts
  where coalesce(is_active, true) = true
) sma
where coalesce(bp.published, false) = true
  and coalesce(bp.share_to_social, false) = true
  and not exists (
    select 1
    from public.social_media_posts smp
    where smp.blog_post_id = bp.id
      and smp.platform = sma.platform
      and coalesce(smp.status, 'draft') in ('draft', 'queued', 'scheduled')
  );
