-- =============================================================================
-- Family Hub — live ETA
--   Anyone in a circle can track when someone will get somewhere (a saved
--   place or any address). Phones looking at it work out the ETA with the free
--   OpenStreetMap router and share it here so the whole family sees the same
--   number. When the person gets there, whoever set it up is told.
-- =============================================================================

create table if not exists public.eta_watches (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles (id) on delete cascade,
  subject_id uuid not null references auth.users (id) on delete cascade,
  created_by uuid not null default auth.uid() references auth.users (id) on delete cascade,
  dest_name text not null check (char_length(dest_name) between 1 and 120),
  dest_lat double precision not null check (dest_lat between -90 and 90),
  dest_lng double precision not null check (dest_lng between -180 and 180),
  place_id uuid references public.places (id) on delete set null,
  active boolean not null default true,
  eta_seconds int,
  distance_m int,
  route jsonb,
  computed_at timestamptz,
  arrived_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists eta_watches_subject on public.eta_watches (subject_id) where active;
alter table public.eta_watches enable row level security;

drop policy if exists "circle sees etas" on public.eta_watches;
create policy "circle sees etas" on public.eta_watches for select to authenticated using (is_circle_member(circle_id));
drop policy if exists "circle sets etas" on public.eta_watches;
create policy "circle sets etas" on public.eta_watches for insert to authenticated
  with check (created_by = auth.uid() and is_circle_member(circle_id)
              and exists (select 1 from circle_members where circle_id = eta_watches.circle_id and user_id = subject_id));
-- anyone in the circle can refresh the numbers or stop it
drop policy if exists "circle updates etas" on public.eta_watches;
create policy "circle updates etas" on public.eta_watches for update to authenticated
  using (is_circle_member(circle_id)) with check (is_circle_member(circle_id));
drop policy if exists "circle removes etas" on public.eta_watches;
create policy "circle removes etas" on public.eta_watches for delete to authenticated using (is_circle_member(circle_id));

-- one live ETA per person at a time: a new one replaces the old
create or replace function public.eta_one_per_person() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update eta_watches set active = false where subject_id = new.subject_id and active and id <> new.id;
  return new;
end $$;
drop trigger if exists eta_one_per_person on public.eta_watches;
create trigger eta_one_per_person after insert on public.eta_watches
for each row execute function public.eta_one_per_person();

-- called after each location upload: arrived?
create or replace function public.eta_check_arrival(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  w record;
  loc member_locations%rowtype;
begin
  select * into loc from member_locations where user_id = p_user;
  if not found then return; end if;
  -- forgotten ones end by themselves
  update eta_watches set active = false where subject_id = p_user and active and created_at < now() - interval '12 hours';
  for w in
    update eta_watches set active = false, arrived_at = now(), eta_seconds = 0
    where subject_id = p_user and active
      and (distance_m(dest_lat, dest_lng, loc.lat, loc.lng) <= 150
           or (place_id is not null and loc.place_id = place_id))
    returning *
  loop
    if w.created_by <> p_user then
      perform notify_users(array[w.created_by], w.circle_id, 'eta',
        join_names(array[p_user]) || ' has arrived',
        join_names(array[p_user]) || ' got to ' || w.dest_name || '.',
        jsonb_build_object('user_id', p_user));
    end if;
  end loop;
end $$;
revoke execute on function public.eta_check_arrival(uuid) from public, anon, authenticated;
revoke execute on function public.eta_one_per_person() from public, anon, authenticated;

do $$ begin
  alter publication supabase_realtime add table public.eta_watches;
exception when duplicate_object then null;
end $$;

create or replace function public.report_locations(p_points jsonb, p_battery real default null,
                                                   p_charging boolean default null, p_device text default null,
                                                   p_offline_since timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  pt jsonb;
  old_batt real;
  n int := 0;
  prof profiles%rowtype;
  first_pt jsonb;
  prev member_locations%rowtype;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  select * into prof from profiles where id = uid;
  if prof.sharing_paused then
    return jsonb_build_object('accepted', 0, 'paused', true);
  end if;
  -- only the account's active phone shares location
  if p_device is not null and prof.active_device is not null and p_device <> prof.active_device then
    return jsonb_build_object('accepted', 0, 'paused', false,
      'device', case when exists (select 1 from user_devices where user_id = uid and device_id = p_device) then 'standby' else 'removed' end);
  end if;

  if prof.device_switched then
    -- just switched phones: start from the new phone's first point as if it had always been there
    select value into first_pt from jsonb_array_elements(coalesce(p_points, '[]'::jsonb))
    order by (value->>'t')::double precision limit 1;
    if first_pt is not null then
      update member_locations set lat = (first_pt->>'lat')::double precision, lng = (first_pt->>'lng')::double precision,
        updated_at = least(updated_at, to_timestamp((first_pt->>'t')::double precision / 1000) - interval '1 second'),
        speed = 0, activity = 'still', is_driving = false
      where user_id = uid;
      update profiles set device_switched = false where id = uid;
    end if;
  end if;

  select battery into old_batt from member_locations where user_id = uid;

  for pt in
    select value from jsonb_array_elements(coalesce(p_points, '[]'::jsonb)) order by (value->>'t')::double precision
    limit 500
  loop
    select * into prev from member_locations where user_id = uid;
    if flight_step(uid, prev.lat, prev.lng, prev.updated_at,
                   (pt->>'lat')::double precision, (pt->>'lng')::double precision,
                   (pt->>'speed')::real, (pt->>'alt')::real, (pt->>'accuracy')::real,
                   to_timestamp((pt->>'t')::double precision / 1000), p_offline_since) then
      continue;
    end if;
    perform process_point(uid, (pt->>'lat')::double precision, (pt->>'lng')::double precision,
                          (pt->>'accuracy')::real, (pt->>'speed')::real, (pt->>'heading')::real,
                          to_timestamp((pt->>'t')::double precision / 1000));
    if (select in_air from flight_state where user_id = uid) then
      update member_locations set activity = 'flying', is_driving = false where user_id = uid;
    end if;
    n := n + 1;
  end loop;

  if p_battery is not null and p_battery >= 0 then
    update member_locations set battery = p_battery, is_charging = p_charging where user_id = uid;
    if p_battery <= fh_setting('low_battery') and coalesce(old_batt, 1) > fh_setting('low_battery')
       and not coalesce(p_charging, false) then
      perform notify_low_battery(uid, p_battery);
    end if;
  end if;

  if n > 0 then perform eta_check_arrival(uid); end if;

  return jsonb_build_object('accepted', n, 'paused', false, 'device', 'active');
end $$;

