-- =============================================================================
-- Family Hub — one account on more than one phone
--   Only the account's *active* phone shares location. Signing in on another
--   phone either replaces the old one or keeps it as a standby phone; a standby
--   phone can take over with one tap. Switching is silent: no arrive/leave
--   alerts, no fake journey between the two phones, nothing lost.
-- =============================================================================

create table if not exists public.user_devices (
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id text not null check (char_length(device_id) between 8 and 64),
  label text check (char_length(label) <= 80),
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (user_id, device_id)
);
alter table public.user_devices enable row level security;
drop policy if exists "own devices" on public.user_devices;
create policy "own devices" on public.user_devices for select to authenticated using (user_id = auth.uid());

alter table public.profiles add column if not exists active_device text;
-- set when the active phone changes: the next fix moves you there without a "journey"
alter table public.profiles add column if not exists device_switched boolean not null default false;

-- where this phone stands: active / standby / removed (replaced by another phone)
create or replace function public.device_status(p_device text, p_label text default null, p_registered boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  known boolean;
  act text;
  others int;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  known := exists (select 1 from user_devices where user_id = uid and device_id = p_device);
  select active_device into act from profiles where id = uid;
  select count(*) into others from user_devices where user_id = uid and device_id <> p_device;

  -- this phone was set up before but another phone replaced it
  if p_registered and not known and others > 0 then
    return jsonb_build_object('state', 'removed');
  end if;

  insert into user_devices (user_id, device_id, label) values (uid, p_device, p_label)
  on conflict (user_id, device_id) do update set last_seen = now(), label = coalesce(excluded.label, user_devices.label);

  -- first phone on the account (or the active one disappeared): it's the active one
  if act is null or not exists (select 1 from user_devices where user_id = uid and device_id = act) then
    update profiles set active_device = p_device where id = uid;
    act := p_device;
  end if;

  return jsonb_build_object(
    'state', case when act = p_device then 'active' else 'standby' end,
    'new', not known,
    'others', others,
    'active_label', (select label from user_devices where user_id = uid and device_id = act));
end $$;

-- make this phone the active one; p_replace also forgets every other phone
create or replace function public.use_this_device(p_device text, p_replace boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from user_devices where user_id = uid and device_id = p_device) then
    raise exception 'unknown device';
  end if;
  if p_replace then
    delete from user_devices where user_id = uid and device_id <> p_device;
  end if;
  if (select active_device from profiles where id = uid) is distinct from p_device then
    update profiles set active_device = p_device, device_switched = true where id = uid;
    -- places are re-learnt quietly from the new phone's first fix (never an alert)
    delete from member_place_state where user_id = uid;
    -- no journey between where the two phones were
    if exists (select 1 from motion_state where user_id = uid and active_trip is not null) then
      perform finish_trip(uid, null, null, now());
    end if;
    update motion_state set anchor_lat = null, anchor_lng = null, anchor_at = null, first_move_at = null, drive_notified = false
    where user_id = uid;
  end if;
end $$;

create or replace function public.report_locations(p_points jsonb, p_battery real default null,
                                                   p_charging boolean default null, p_device text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  pt jsonb;
  old_batt real;
  n int := 0;
  prof profiles%rowtype;
  first_pt jsonb;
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
    perform process_point(uid, (pt->>'lat')::double precision, (pt->>'lng')::double precision,
                          (pt->>'accuracy')::real, (pt->>'speed')::real, (pt->>'heading')::real,
                          to_timestamp((pt->>'t')::double precision / 1000));
    n := n + 1;
  end loop;

  if p_battery is not null and p_battery >= 0 then
    update member_locations set battery = p_battery, is_charging = p_charging where user_id = uid;
    if p_battery <= fh_setting('low_battery') and coalesce(old_batt, 1) > fh_setting('low_battery')
       and not coalesce(p_charging, false) then
      perform notify_low_battery(uid, p_battery);
    end if;
  end if;

  return jsonb_build_object('accepted', n, 'paused', false, 'device', 'active');
end $$;

-- the old 3-argument version would let a standby phone through: route everything to the new one
drop function if exists public.report_locations(jsonb, real, boolean);

grant execute on function public.device_status(text, text, boolean) to authenticated;
grant execute on function public.use_this_device(text, boolean) to authenticated;
grant execute on function public.report_locations(jsonb, real, boolean, text) to authenticated;
revoke execute on function public.device_status(text, text, boolean) from public, anon;
revoke execute on function public.use_this_device(text, boolean) from public, anon;
revoke execute on function public.report_locations(jsonb, real, boolean, text) from public, anon;
