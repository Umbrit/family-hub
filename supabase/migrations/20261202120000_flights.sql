-- =============================================================================
-- Family Hub — flights
--   Detects flying from the location itself (not just airplane mode):
--   * airborne: GPS speed >= 70 m/s (250 km/h), or two fixes that far apart that
--     fast, or high altitude while moving fast
--   * landed: back under 25 m/s at low altitude for 2 minutes, or a fix after a
--     long gap that is hundreds of km away (phone was off / in airplane mode the
--     whole flight). Time offline (uploads failing) counts as extra evidence.
--   Family get "took off" (when it's live) and "landed" alerts; the flight is
--   saved as a journey and nothing in the air counts as driving.
-- =============================================================================

alter table public.member_locations drop constraint if exists member_locations_activity_check;
alter table public.member_locations add constraint member_locations_activity_check
  check (activity in ('still', 'walking', 'running', 'cycling', 'driving', 'flying'));
alter table public.trips drop constraint if exists trips_mode_check;
alter table public.trips add constraint trips_mode_check check (mode in ('walk', 'run', 'cycle', 'drive', 'fly'));

create table if not exists public.flight_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  in_air boolean not null default false,
  since timestamptz,
  from_lat double precision,
  from_lng double precision,
  max_speed real,
  slow_since timestamptz,
  -- a first fast fix waits for a second one that really covers ground (GPS glitches jump and come back)
  pending_at timestamptz,
  pending_lat double precision,
  pending_lng double precision,
  pending_fixes int not null default 0
);
alter table public.flight_state enable row level security;
revoke all on public.flight_state from anon, authenticated;

create or replace function public.notify_flight(p_user uuid, p_title text, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare c record;
begin
  for c in select distinct cm.circle_id from circle_members cm where cm.user_id = p_user loop
    perform notify_users(
      array(select cm.user_id from circle_members cm
            where cm.circle_id = c.circle_id and cm.user_id <> p_user
              -- people on the same plane don't need telling
              and not coalesce((select in_air from flight_state f where f.user_id = cm.user_id), false)),
      c.circle_id, 'flight', p_title, p_body, jsonb_build_object('user_id', p_user));
  end loop;
end $$;

create or replace function public.flight_landed(p_user uuid, p_lat double precision, p_lng double precision,
                                                p_t timestamptz, p_from_lat double precision, p_from_lng double precision,
                                                p_since timestamptz, p_max real)
returns void language plpgsql security definer set search_path = public as $$
declare
  mins int := greatest(1, round(extract(epoch from (p_t - p_since)) / 60));
  near record;
begin
  update flight_state set in_air = false, slow_since = null where user_id = p_user;
  -- the flight is one journey; anything the drive logic made in that window goes
  delete from trips where user_id = p_user and mode <> 'fly' and started_at >= p_since - interval '2 minutes' and started_at <= p_t;
  insert into trips (user_id, status, started_at, ended_at, start_lat, start_lng, end_lat, end_lng, distance_m, max_speed, mode, passengers)
  values (p_user, 'done', p_since, p_t, p_from_lat, p_from_lng, p_lat, p_lng,
          distance_m(p_from_lat, p_from_lng, p_lat, p_lng), p_max, 'fly', '{}');
  update motion_state set active_trip = null, anchor_lat = p_lat, anchor_lng = p_lng, anchor_at = p_t,
                          first_move_at = null, drive_notified = false
  where user_id = p_user;
  update member_locations set activity = 'still', is_driving = false where user_id = p_user;
  if p_t > now() - interval '3 hours' then
    select p.name, distance_m(p.lat, p.lng, p_lat, p_lng) d into near
    from places p join circle_members cm on cm.circle_id = p.circle_id and cm.user_id = p_user
    order by distance_m(p.lat, p.lng, p_lat, p_lng) limit 1;
    perform notify_flight(p_user, join_names(array[p_user]) || ' has landed ✈️',
      'After a ' || case when mins >= 60 then (mins / 60) || ' hr ' || (mins % 60) || ' min' else mins || ' min' end || ' flight'
      || case when near.d is not null and near.d < 50000 then ', near ' || near.name else '' end || '.');
  end if;
end $$;

-- runs for each point before the normal journey / place logic
drop function if exists public.flight_step(uuid, double precision, double precision, timestamptz, double precision, double precision, real, real, real, timestamptz, timestamptz);
create or replace function public.flight_step(p_user uuid, prev_lat double precision, prev_lng double precision, prev_t timestamptz,
                                              p_lat double precision, p_lng double precision, p_speed real, p_alt real,
                                              p_acc real, p_t timestamptz, p_offline_since timestamptz)
returns boolean language plpgsql security definer set search_path = public as $$
-- true = hold this point back (a lone fast fix waiting for confirmation)
declare
  fs flight_state%rowtype;
  dist double precision;
  dt double precision;
  implied double precision;
  v double precision;
  airborne boolean;
  gap_flight boolean;
begin
  if p_t > now() + interval '5 minutes' then p_t := now(); end if;
  if prev_t is null or p_t <= prev_t or coalesce(p_acc, 0) > 500 then return false; end if;
  dist := distance_m(prev_lat, prev_lng, p_lat, p_lng);
  dt := extract(epoch from (p_t - prev_t));
  implied := dist / greatest(dt, 1);
  v := greatest(coalesce(p_speed, 0), case when dt >= 20 then implied else 0 end);
  airborne := coalesce(p_speed, 0) >= 70
           or (dt >= 20 and dist >= 3000 and implied >= 70)
           or (coalesce(p_alt, 0) >= 2500 and v >= 40);
  -- a long silence then hundreds of km away: flown with the phone off / in airplane mode
  gap_flight := dt >= 1200 and implied >= 55 and dist >= 150000
             or (p_offline_since is not null and p_offline_since <= prev_t + interval '15 minutes'
                 and dt >= 1200 and implied >= 40 and dist >= 80000);

  insert into flight_state (user_id) values (p_user) on conflict do nothing;
  select * into fs from flight_state where user_id = p_user;

  if not fs.in_air then
    -- after a long silence far away and now on the ground: that was a flight
    if gap_flight and coalesce(p_speed, 0) < 70 and coalesce(p_alt, 0) < 2500 then
      update flight_state set pending_at = null, pending_fixes = 0 where user_id = p_user;
      perform flight_landed(p_user, p_lat, p_lng, p_t, prev_lat, prev_lng, prev_t, implied::real);
      return false;
    end if;
    if airborne and fs.pending_at is null then
      update flight_state set pending_at = prev_t, pending_lat = prev_lat, pending_lng = prev_lng, pending_fixes = 1
      where user_id = p_user;
      return true;
    elsif airborne then
      update flight_state set pending_fixes = pending_fixes + 1 where user_id = p_user;
      if not (distance_m(fs.pending_lat, fs.pending_lng, p_lat, p_lng) >= 5000
              and distance_m(fs.pending_lat, fs.pending_lng, p_lat, p_lng) / greatest(extract(epoch from (p_t - fs.pending_at)), 1) >= 50) then
        return false;
      end if;
      -- took off: close any journey on the ground at the last ground fix
      if exists (select 1 from motion_state where user_id = p_user and active_trip is not null) then
        perform finish_trip(p_user, prev_lat, prev_lng, prev_t);
      end if;
      update flight_state set in_air = true, since = fs.pending_at, from_lat = fs.pending_lat, from_lng = fs.pending_lng,
                              max_speed = v, slow_since = null, pending_at = null, pending_fixes = 0 where user_id = p_user;
      if p_t > now() - interval '30 minutes' then
        perform notify_flight(p_user, join_names(array[p_user]) || ' took off ✈️', 'You’ll get an alert when they land.');
      end if;
    elsif fs.pending_at is not null then
      update flight_state set pending_at = null, pending_fixes = 0 where user_id = p_user;
    end if;
    if not airborne then return false; end if;
  else
    update flight_state set max_speed = greatest(coalesce(max_speed, 0), v) where user_id = p_user;
    if not airborne and v < 25 and coalesce(p_alt, 0) < 2500 then
      if fs.slow_since is null then
        update flight_state set slow_since = p_t where user_id = p_user;
        if dt < 600 then
          update motion_state set anchor_lat = p_lat, anchor_lng = p_lng, anchor_at = p_t, first_move_at = null,
                                  active_trip = null, drive_notified = true where user_id = p_user;
          return false;
        end if;
      elsif p_t - fs.slow_since < interval '2 minutes' and dt < 600 then
        update motion_state set anchor_lat = p_lat, anchor_lng = p_lng, anchor_at = p_t, first_move_at = null,
                                active_trip = null, drive_notified = true where user_id = p_user;
        return false;
      end if;
      perform flight_landed(p_user, p_lat, p_lng, coalesce(fs.slow_since, p_t), fs.from_lat, fs.from_lng, fs.since,
                            greatest(coalesce(fs.max_speed, 0), v)::real);
      return false;
    else
      update flight_state set slow_since = null where user_id = p_user;
    end if;
  end if;
  -- in the air: the plane is not a journey on the ground, and never "started driving"
  update motion_state set anchor_lat = p_lat, anchor_lng = p_lng, anchor_at = p_t, first_move_at = null,
                          active_trip = null, drive_notified = true where user_id = p_user;
  return false;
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

  return jsonb_build_object('accepted', n, 'paused', false, 'device', 'active');
end $$;

drop function if exists public.report_locations(jsonb, real, boolean, text);

revoke execute on function public.flight_step(uuid, double precision, double precision, timestamptz, double precision, double precision, real, real, real, timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.flight_landed(uuid, double precision, double precision, timestamptz, double precision, double precision, timestamptz, real) from public, anon, authenticated;
revoke execute on function public.notify_flight(uuid, text, text) from public, anon, authenticated;
grant execute on function public.report_locations(jsonb, real, boolean, text, timestamptz) to authenticated;
revoke execute on function public.report_locations(jsonb, real, boolean, text, timestamptz) from public, anon;
