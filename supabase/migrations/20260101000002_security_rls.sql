-- =============================================================================
-- 0002  Row Level Security, privileges, review trigger, admin statistics.
--
-- Principle: the anonymous (public) role gets NOTHING. Children submit through the
-- `submit-sample` Edge Function, which uses the service role after validating the input.
-- =============================================================================

alter table public.admin_users            enable row level security;
alter table public.handwriting_samples    enable row level security;
alter table public.submission_rate_limits enable row level security;
alter table public.deletion_log           enable row level security;

-- Supabase grants broad default privileges to anon/authenticated. Remove them explicitly,
-- then grant back only what is needed (defence in depth on top of RLS).
revoke all on public.admin_users, public.handwriting_samples,
              public.submission_rate_limits, public.deletion_log
  from anon, authenticated, public;

-- Admins (authenticated + listed in admin_users) may read samples and edit REVIEW columns only.
grant select on public.handwriting_samples to authenticated;
grant update (review_status, reviewer_note) on public.handwriting_samples to authenticated;
grant select on public.deletion_log to authenticated;
grant select on public.admin_users  to authenticated;

create policy "admins read samples" on public.handwriting_samples
  for select to authenticated using (public.is_admin());

create policy "admins review samples" on public.handwriting_samples
  for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy "admins read deletion log" on public.deletion_log
  for select to authenticated using (public.is_admin());

create policy "admins see their own admin row" on public.admin_users
  for select to authenticated using (user_id = auth.uid());

-- NOTE: there is intentionally NO insert/delete policy on handwriting_samples and NO policy
-- at all for anon. Only the service role (which bypasses RLS) can insert or delete.

-- ---------------------------------------------------------------------------
-- Stamp reviewer + time whenever the status changes; never trust the client for these.
-- ---------------------------------------------------------------------------
create or replace function public.stamp_review()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.review_status is distinct from old.review_status then
    new.reviewed_at := now();
    new.reviewed_by := auth.uid();
  end if;
  return new;
end;
$$;

create trigger hs_stamp_review
  before update on public.handwriting_samples
  for each row execute function public.stamp_review();

-- ---------------------------------------------------------------------------
-- Function privileges
-- ---------------------------------------------------------------------------
revoke all on function public.is_admin()                            from public, anon;
grant  execute on function public.is_admin()                        to authenticated;

revoke all on function public.consume_rate_limit(text, integer, integer) from public, anon, authenticated;
grant  execute on function public.consume_rate_limit(text, integer, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Statistics for the admin dashboard (one round trip). Raises for non-admins.
-- ---------------------------------------------------------------------------
create or replace function public.get_admin_statistics()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare result jsonb;
begin
  if not public.is_admin() then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'total',          count(*),
    'approved',       count(*) filter (where review_status = 'approved'),
    'pending',        count(*) filter (where review_status = 'pending'),
    'rejected',       count(*) filter (where review_status = 'rejected'),
    'unique_writers', count(distinct writer_id),
    'paper',          count(*) filter (where collection_method = 'paper'),
    'digital',        count(*) filter (where collection_method = 'digital'),
    'last_7_days',    count(*) filter (where created_at >= now() - interval '7 days')
  ) into result
  from public.handwriting_samples;

  -- Digits 0..9, zero-filled.
  result := result || jsonb_build_object('by_digit', (
    select jsonb_object_agg(d::text, coalesce(c.n, 0) order by d)
    from generate_series(0, 9) d
    left join (select digit_label, count(*) n from public.handwriting_samples group by 1) c
      on c.digit_label = d
  ));

  -- Every challenge type, zero-filled.
  result := result || jsonb_build_object('by_challenge', (
    select jsonb_object_agg(t, coalesce(c.n, 0) order by t)
    from unnest(array['normal','other_hand','free','scale','big','small','mystery']) t
    left join (select challenge_type, count(*) n from public.handwriting_samples group by 1) c
      on c.challenge_type = t
  ));

  return result;
end;
$$;

revoke all on function public.get_admin_statistics() from public, anon;
grant  execute on function public.get_admin_statistics() to authenticated;

-- ---------------------------------------------------------------------------
-- Storage: two PRIVATE buckets, hard size + MIME limits, admin read-only policies.
-- No policy allows anon (or any non-admin) to read, write, update or delete objects.
-- Uploads/deletes happen only inside Edge Functions with the service role.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('original-handwriting',  'original-handwriting',  false, 12582912, array['image/jpeg','image/png','image/webp']),
  ('processed-handwriting', 'processed-handwriting', false,  2097152, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "admins read handwriting images" on storage.objects
  for select to authenticated
  using (bucket_id in ('original-handwriting','processed-handwriting') and public.is_admin());
