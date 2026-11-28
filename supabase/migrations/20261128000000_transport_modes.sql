-- =============================================================================
-- Family Hub — transport modes: walking, running, cycling, driving
--
-- Journeys now start for any real movement (not only car speeds) and are
-- classified from their speed profile:
--   85th-percentile speed  < 2.4 m/s  → walk   (< 8.6 km/h)
--                          < 3.8 m/s  → run    (< 13.7 km/h)
--                          < 9.5 m/s  → cycle  (< 34 km/h)
--                          otherwise  → drive  (also if ≥ 2 fixes at ≥ 15 m/s)
-- The live status (member_locations.activity) uses the last 5 minutes, so a
-- walk to the car turns into "Driving" once the car moves. "Started driving"
-- alerts only fire for driving.
-- =============================================================================

create or replace function public.fh_setting(key text) returns double precision
language sql immutable as $$
  select case key
    when 'drive_start_speed'     then 6.7    -- (legacy, unused)
    when 'moving_speed'          then 1.0    -- m/s: a fix counts as "moving" for co-travel (walking pace and up)
    when 'drive_end_idle_sec'    then 240    -- (legacy name, kept for compatibility)
    when 'min_trip_m'            then 500    -- shorter rides/drives are discarded as noise
    when 'max_accuracy_m'        then 200    -- worse fixes never trigger place events
    when 'exit_buffer_m'         then 75     -- hysteresis so GPS drift doesn't flap
    when 'group_window_sec'      then 120    -- same place + same direction within this = together
    when 'settle_sec'            then 60     -- wait this long before sending so groups can form
    when 'max_hold_sec'          then 240    -- never hold an alert longer than this
    when 'cotravel_dist_m'       then 200    -- two phones this close at the same time = together
    when 'cotravel_dt_sec'       then 90
    when 'cotravel_lookback_sec' then 900
    when 'low_battery'           then 0.15
    -- journeys
    when 'journey_speed'         then 0.7    -- m/s: a fix counts as moving for journeys
    when 'journey_start_m'       then 150    -- must get this far from where you were still
    when 'still_radius_m'        then 60     -- staying within this = still in the same spot
    when 'journey_end_idle_sec'  then 240    -- still this long ends a journey
    when 'journey_max_acc_m'     then 60     -- fixes worse than this don't move journeys
    when 'live_mode_sec'         then 300    -- live status looks at the last 5 minutes
    when 'min_walk_m'            then 300    -- shorter walks/runs are discarded
    when 'min_trip_sec'          then 120
    when 'walk_max'              then 2.4    -- m/s (85th percentile)
    when 'run_max'               then 3.8
    when 'cycle_max'             then 9.5
    when 'car_speed'             then 15     -- m/s: two fixes this fast = a vehicle
  end
$$;

alter table public.member_locations
  add column if not exists activity text not null default 'still'
  check (activity in ('still', 'walking', 'running', 'cycling', 'driving'));

alter table public.trips
  add column if not exists mode text not null default 'drive'
  check (mode in ('walk', 'run', 'cycle', 'drive'));

alter table public.motion_state
  add column if not exists anchor_lat double precision,
  add column if not exists anchor_lng double precision,
  add column if not exists anchor_at timestamptz,
  add column if not exists first_move_at timestamptz,
  add column if not exists drive_notified boolean not null default false;

-- -----------------------------------------------------------------------------
-- Classification
-- -----------------------------------------------------------------------------
create or replace function public.journey_mode(p_user uuid, p_from timestamptz, p_to timestamptz)
returns text language sql stable security definer set search_path = public as $$
  with s as (
    select speed from location_history
    where user_id = p_user and recorded_at between p_from and p_to
      and speed is not null and coalesce(accuracy, 0) <= fh_setting('journey_max_acc_m')
  ), agg as (
    select percentile_cont(0.85) within group (order by speed) as p85,
           count(*) filter (where speed >= fh_setting('car_speed')) as fast
    from s
  )
  select case
    when fast >= 2 then 'drive'
    when p85 is null or p85 < fh_setting('walk_max') then 'walk'
    when p85 < fh_setting('run_max') then 'run'
    when p85 < fh_setting('cycle_max') then 'cycle'
    else 'drive'
  end from agg
$$;

create or replace function public.mode_activity(p_mode text) returns text
language sql immutable as $$
  select case p_mode when 'walk' then 'walking' when 'run' then 'running' when 'cycle' then 'cycling'
                     when 'drive' then 'driving' else 'still' end
$$;

-- -----------------------------------------------------------------------------
-- Location ingestion (journeys + places)
-- -----------------------------------------------------------------------------
create or replace function public.process_point(p_user uuid, p_lat double precision, p_lng double precision,
                                                p_acc real, p_speed real, p_heading real, p_t timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  prev member_locations%rowtype;
  ms motion_state%rowtype;
  spd real := p_speed;
  step double precision := 0;
  activity text := 'still';
  live_mode text;
  cur_place uuid;
  pl record;
  st member_place_state%rowtype;
  d double precision;
  d_anchor double precision;
  now_inside boolean;
  good_fix boolean := coalesce(p_acc, 0) <= fh_setting('max_accuracy_m');
  journey_fix boolean := coalesce(p_acc, 0) <= fh_setting('journey_max_acc_m');
  moving boolean;
  t trips%rowtype;
  has_prev boolean;
  start_at timestamptz;
begin
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then return; end if;
  -- reject clock-skewed future points
  if p_t > now() + interval '5 minutes' then p_t := now(); end if;

  select * into prev from member_locations where user_id = p_user;
  has_prev := found;

  if has_prev and p_t <= prev.updated_at then
    -- late, out-of-order sample from a batch: keep for history only
    insert into location_history (user_id, lat, lng, accuracy, speed, recorded_at)
    values (p_user, p_lat, p_lng, p_acc, greatest(coalesce(p_speed, 0), 0), p_t);
    return;
  end if;

  if has_prev then
    step := distance_m(prev.lat, prev.lng, p_lat, p_lng);
    if spd is null or spd < 0 then
      spd := step / greatest(extract(epoch from (p_t - prev.updated_at)), 1);
    end if;
  end if;
  spd := greatest(coalesce(spd, 0), 0);
  moving := spd >= fh_setting('journey_speed');

  insert into location_history (user_id, lat, lng, accuracy, speed, recorded_at)
  values (p_user, p_lat, p_lng, p_acc, spd, p_t);

  -- ---- journeys: walking / running / cycling / driving ----
  insert into motion_state (user_id) values (p_user) on conflict do nothing;
  select * into ms from motion_state where user_id = p_user for update;

  if ms.active_trip is not null then
    select * into t from trips where id = ms.active_trip;
    if journey_fix then
      update trips set distance_m = distance_m + step, max_speed = greatest(max_speed, spd), end_lat = p_lat, end_lng = p_lng
      where id = ms.active_trip;
    end if;
    if moving or (journey_fix and step >= 30) then
      update motion_state set last_moving_at = p_t where user_id = p_user;
      ms.last_moving_at := p_t;
    end if;

    if not moving and p_t - ms.last_moving_at >= make_interval(secs => fh_setting('journey_end_idle_sec')) then
      perform finish_trip(p_user, p_lat, p_lng, ms.last_moving_at);
      update motion_state set anchor_lat = p_lat, anchor_lng = p_lng, anchor_at = p_t, first_move_at = null, drive_notified = false
      where user_id = p_user;
      activity := 'still';
    else
      live_mode := journey_mode(p_user, greatest(t.started_at, p_t - make_interval(secs => fh_setting('live_mode_sec'))), p_t);
      update trips set mode = journey_mode(p_user, t.started_at, p_t) where id = t.id;
      activity := mode_activity(live_mode);
      if live_mode = 'drive' and not ms.drive_notified then
        update motion_state set drive_notified = true where user_id = p_user;
        perform notify_drive_start(p_user);
      end if;
    end if;
  elsif journey_fix then
    if ms.anchor_at is null then
      ms.anchor_lat := p_lat; ms.anchor_lng := p_lng; ms.anchor_at := p_t;
      update motion_state set anchor_lat = p_lat, anchor_lng = p_lng, anchor_at = p_t where user_id = p_user;
    end if;
    d_anchor := distance_m(ms.anchor_lat, ms.anchor_lng, p_lat, p_lng);

    if d_anchor >= fh_setting('journey_start_m') and (moving or ms.first_move_at is not null) then
      -- a real journey: it began when we first started moving away from the anchor
      start_at := coalesce(ms.first_move_at, p_t);
      insert into trips (user_id, started_at, start_lat, start_lng, end_lat, end_lng, distance_m, max_speed, mode)
      values (p_user, start_at, ms.anchor_lat, ms.anchor_lng, p_lat, p_lng, d_anchor, spd, journey_mode(p_user, start_at, p_t))
      returning * into t;
      update motion_state set active_trip = t.id, last_moving_at = p_t, first_move_at = null, drive_notified = (t.mode = 'drive')
      where user_id = p_user;
      activity := mode_activity(t.mode);
      if t.mode = 'drive' then perform notify_drive_start(p_user); end if;
    elsif moving then
      if ms.first_move_at is null or p_t - ms.first_move_at > interval '10 minutes' then
        update motion_state set first_move_at = p_t where user_id = p_user;
      end if;
    elsif d_anchor <= fh_setting('still_radius_m') then
      update motion_state set anchor_at = p_t, first_move_at = null where user_id = p_user; -- still here
    else
      -- settled somewhere new without a real journey: re-anchor here
      update motion_state set anchor_lat = p_lat, anchor_lng = p_lng, anchor_at = p_t, first_move_at = null where user_id = p_user;
    end if;
  end if;

  -- ---- place transitions (unlimited places, evaluated server side) ----
  for pl in
    select p.* from places p join circle_members cm on cm.circle_id = p.circle_id and cm.user_id = p_user
  loop
    d := distance_m(pl.lat, pl.lng, p_lat, p_lng);
    select * into st from member_place_state where user_id = p_user and place_id = pl.id;

    if not found then
      -- first fix for this place: initialise silently, never alert
      if good_fix then
        insert into member_place_state values (p_user, pl.id, d <= pl.radius, p_t);
        if d <= pl.radius then cur_place := pl.id; end if;
      end if;
      continue;
    end if;

    now_inside := st.inside;
    if good_fix then
      if not st.inside and d <= pl.radius then
        now_inside := true;
      elsif st.inside and d > pl.radius + fh_setting('exit_buffer_m')
            and d - coalesce(p_acc, 0) > pl.radius then
        now_inside := false;
      end if;
    end if;

    if now_inside <> st.inside then
      update member_place_state set inside = now_inside, changed_at = p_t
      where user_id = p_user and place_id = pl.id;
      insert into place_events (place_id, circle_id, user_id, event_type, occurred_at, lat, lng)
      values (pl.id, pl.circle_id, p_user, case when now_inside then 'arrive' else 'leave' end, p_t, p_lat, p_lng);
    end if;
    if now_inside then cur_place := pl.id; end if;
  end loop;

  insert into member_locations (user_id, lat, lng, accuracy, speed, heading, is_driving, activity, place_id, updated_at)
  values (p_user, p_lat, p_lng, p_acc, spd, p_heading, activity = 'driving', activity, cur_place, p_t)
  on conflict (user_id) do update set
    lat = excluded.lat, lng = excluded.lng, accuracy = excluded.accuracy, speed = excluded.speed,
    heading = excluded.heading, is_driving = excluded.is_driving, activity = excluded.activity,
    place_id = excluded.place_id, updated_at = excluded.updated_at;
end $$;

create or replace function public.finish_trip(p_user uuid, p_lat double precision, p_lng double precision,
                                              p_end timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  t trips%rowtype;
  pax uuid[];
  final_mode text;
begin
  select tr.* into t from trips tr join motion_state m on m.active_trip = tr.id where m.user_id = p_user;
  update motion_state set active_trip = null, drive_notified = false where user_id = p_user;
  if t.id is null then return; end if;

  final_mode := journey_mode(p_user, t.started_at, p_end);
  if p_end - t.started_at < make_interval(secs => fh_setting('min_trip_sec'))
     or t.distance_m < (case when final_mode in ('walk', 'run') then fh_setting('min_walk_m') else fh_setting('min_trip_m') end) then
    delete from trips where id = t.id;
    return;
  end if;

  select coalesce(array_agg(distinct cm2.user_id), '{}') into pax
  from circle_members cm1 join circle_members cm2 on cm1.circle_id = cm2.circle_id
  where cm1.user_id = p_user and cm2.user_id <> p_user
    and travelled_together(p_user, cm2.user_id, t.started_at, p_end);

  update trips set status = 'done', ended_at = p_end, mode = final_mode,
                   end_lat = coalesce(p_lat, end_lat), end_lng = coalesce(p_lng, end_lng), passengers = pax
  where id = t.id;
end $$;

create or replace function public.close_stale_trips() returns void
language plpgsql security definer set search_path = public as $$
declare m record;
begin
  for m in
    select ms.user_id, ml.lat, ml.lng, ms.last_moving_at from motion_state ms
    left join member_locations ml on ml.user_id = ms.user_id
    where ms.active_trip is not null
      and ms.last_moving_at < now() - make_interval(secs => fh_setting('journey_end_idle_sec') + 120)
  loop
    perform finish_trip(m.user_id, m.lat, m.lng, m.last_moving_at);
    update motion_state set anchor_lat = m.lat, anchor_lng = m.lng, anchor_at = now(), first_move_at = null
    where user_id = m.user_id;
    update member_locations set is_driving = false, activity = 'still' where user_id = m.user_id;
  end loop;
end $$;

revoke execute on function public.journey_mode(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function public.mode_activity(text) from public, anon, authenticated;
