-- =============================================================================
-- Family Hub — "At Home" must match where the phone is
--   Leaving a place waits for two good fixes, but in the meantime a precise fix
--   well outside the zone no longer shows as "At <place>": one far fix from a
--   phone that then went quiet left people shown "At Home" 5 miles away.
-- =============================================================================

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
  -- arriving can use a fair fix; leaving needs a genuinely good one (coarse cell/wifi fixes of
  -- 100-200 m jump around and used to look like leaving and arriving within a minute)
  good_fix boolean := coalesce(p_acc, 0) <= 100;
  good_leave boolean := coalesce(p_acc, 0) <= 50;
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

  -- a coarse fix right after a precise one is not where the phone really is: keep it in the history
  -- but don't move the person (this made family see "Near Home" instead of "At Home")
  if has_prev and coalesce(p_acc, 0) > 100 and coalesce(prev.accuracy, 0) <= 65 and p_t - prev.updated_at < interval '5 minutes' then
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
      elsif st.inside and good_leave then
        if d > pl.radius + fh_setting('exit_buffer_m') and d - coalesce(p_acc, 0) > pl.radius then
          -- clearly outside the zone. A single odd fix is not leaving: it takes at least
          -- two fixes outside, spread over enough time (short when far away or moving fast,
          -- longer when just beyond the edge)
          if st.outside_since is null then
            update member_place_state set outside_since = p_t, outside_fixes = 1
            where user_id = p_user and place_id = pl.id;
          else
            update member_place_state set outside_fixes = outside_fixes + 1
            where user_id = p_user and place_id = pl.id;
            if st.outside_fixes + 1 >= 2
               and p_t - st.outside_since >= make_interval(secs =>
                     case when d > pl.radius + greatest(250, pl.radius) or coalesce(spd, 0) >= 4
                          then 30 else 120 end) then
              now_inside := false;
            end if;
          end if;
        elsif st.outside_since is not null then
          -- back inside (or within the drift margin): start over
          update member_place_state set outside_since = null, outside_fixes = 0
          where user_id = p_user and place_id = pl.id;
        end if;
      end if;
    end if;

    if now_inside <> st.inside then
      update member_place_state set inside = now_inside, changed_at = p_t, outside_since = null, outside_fixes = 0
      where user_id = p_user and place_id = pl.id;
      insert into place_events (place_id, circle_id, user_id, event_type, occurred_at, lat, lng)
      values (pl.id, pl.circle_id, p_user, case when now_inside then 'arrive' else 'leave' end, p_t, p_lat, p_lng);
    end if;
    -- "At <place>" only while the phone really is there: a precise fix well outside the zone means
    -- they've gone (the leave alert still waits for a second fix), so don't keep saying "At Home"
    if now_inside and (not good_leave or d <= pl.radius + fh_setting('exit_buffer_m')) then cur_place := pl.id; end if;
  end loop;

  insert into member_locations (user_id, lat, lng, accuracy, speed, heading, is_driving, activity, place_id, updated_at)
  values (p_user, p_lat, p_lng, p_acc, spd, p_heading, activity = 'driving', activity, cur_place, p_t)
  on conflict (user_id) do update set
    lat = excluded.lat, lng = excluded.lng, accuracy = excluded.accuracy, speed = excluded.speed,
    heading = excluded.heading, is_driving = excluded.is_driving, activity = excluded.activity,
    place_id = excluded.place_id, updated_at = excluded.updated_at;
end $$;
