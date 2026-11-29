-- =============================================================================
-- Family Hub — live mode: while someone has the app open, family phones report
-- more often so the map is smooth; when nobody is looking they relax again.
-- =============================================================================
alter table public.profiles add column if not exists watching_at timestamptz;

-- "I have the app open right now" (called every ~20 s while it is)
create or replace function public.set_watching() returns void
language sql security definer set search_path = public as $$
  update profiles set watching_at = now() where id = auth.uid();
$$;

-- is anyone else in my circles looking at the app right now?
create or replace function public.circle_watched() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from circle_members me
    join circle_members o on o.circle_id = me.circle_id and o.user_id <> me.user_id
    join profiles p on p.id = o.user_id
    where me.user_id = auth.uid() and p.watching_at > now() - interval '60 seconds'
  );
$$;

grant execute on function public.set_watching() to authenticated;
grant execute on function public.circle_watched() to authenticated;
revoke execute on function public.set_watching() from public, anon;
revoke execute on function public.circle_watched() from public, anon;
