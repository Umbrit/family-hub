-- Splits a stretch of fixes into legs: walking, running, cycling, driving. Speed comes from ground really covered
-- (a phone's own speed reading jumps about on foot), and a leg only counts once it has lasted a while,
-- so red lights, a dash across the road or one bad fix don't start a new one.
create or replace function public.journey_legs(p_user uuid, p_from timestamptz, p_to timestamptz)
returns table (leg_from timestamptz, leg_to timestamptz, mode text)
language plpgsql stable security definer set search_path = public as $$
declare
  t double precision[]; la double precision[]; ln double precision[]; sp double precision[];
  v double precision[]; n int; i int; j int; k int; m int;
  fast boolean; a int;
  -- runs: s = start index, e = end index, kd = kind
  rs int[] := '{}'; re int[] := '{}'; rk text[] := '{}';
  os int[]; oe int[]; ok text[];
  dur double precision; met double precision; kind text; prev text;
  q50 double precision; q75 double precision; top double precision; rises int; last_rise double precision;
begin
  select array_agg(extract(epoch from recorded_at)::double precision order by recorded_at), array_agg(lat order by recorded_at),
         array_agg(lng order by recorded_at), array_agg(coalesce(speed, 0)::double precision order by recorded_at), count(*)
    into t, la, ln, sp, n
  from (select distinct on (recorded_at) * from location_history
        where user_id = p_user and recorded_at between p_from and p_to and coalesce(accuracy, 0) <= 40 order by recorded_at) h;
  if coalesce(n, 0) < 3 then
    return query select p_from, p_to, journey_mode(p_user, p_from, p_to);
    return;
  end if;

  -- ground speed around each fix: straight line across about 50 seconds
  for i in 1..n loop
    j := i; k := i;
    while j > 1 and t[i] - t[j - 1] <= 25 loop j := j - 1; end loop;
    while k < n and t[k + 1] - t[i] <= 25 loop k := k + 1; end loop;
    if t[k] - t[j] < 25 then
      if j > 1 and t[j] - t[j - 1] <= 120 then j := j - 1; end if;
      if k < n and t[k + 1] - t[k] <= 120 then k := k + 1; end if;
    end if;
    v[i] := case when t[k] - t[j] >= 5 then distance_m(la[j], ln[j], la[k], ln[k]) / (t[k] - t[j]) else sp[i] end;
    -- a position that jumps isn't movement unless the phone also felt some speed
    v[i] := least(v[i], (select percentile_cont(0.7) within group (order by x) * 1.4 + 0.4 from unnest(sp[j:k]) x));
  end loop;

  -- stretches on foot, on wheels, or stopped
  prev := null;
  for i in 1..n loop
    kind := case when v[i] >= (case when prev = 'fast' then 2.3 else 2.8 end) then 'fast' when v[i] >= 0.5 then 'slow' else 'stop' end;
    if kind = prev then re[cardinality(re)] := i;
    else rs := rs || i; re := re || i; rk := rk || kind; end if;
    prev := kind;
  end loop;
  -- stops and short hesitations belong to the walk around them
  os := '{}'; oe := '{}'; ok := '{}';
  for i in 1..cardinality(rs) loop
    kind := case when rk[i] = 'fast' then 'fast' else 'slow' end;
    if cardinality(os) > 0 and ok[cardinality(ok)] = kind then oe[cardinality(oe)] := re[i];
    else os := os || rs[i]; oe := oe || re[i]; ok := ok || kind; end if;
  end loop;

  -- which stretches are real?
  rs := '{}'; re := '{}'; rk := '{}';
  for i in 1..cardinality(os) loop
    a := greatest(os[i] - 1, 1); -- from the fix before, so no time falls between stretches
    dur := t[oe[i]] - t[a]; met := 0; m := 0;
    for j in a + 1..oe[i] loop
      if v[j] >= 0.5 then met := met + v[j] * least(t[j] - t[j - 1], 120); end if;
    end loop;
    m := oe[i] - os[i] + 1;
    if ok[i] = 'fast' then
      if dur < 40 or met < 200 or m < 3 then kind := null;
      else
        select percentile_cont(0.5) within group (order by x), percentile_cont(0.75) within group (order by x)
          into q50, q75 from unnest(v[os[i]:oe[i]]) x where x >= 2;
        top := 0; rises := 0; last_rise := 0;
        for j in os[i]..oe[i] loop
          if j + 2 <= oe[i] then top := greatest(top, least(sp[j], sp[j + 1], sp[j + 2], v[j + 1] * 1.3)); end if;
          if sp[j] >= 8.5 and v[j] >= 4 and t[j] > last_rise + 15 then
            k := j - 1;
            while k >= os[i] and t[j] - t[k] <= 12 loop
              if sp[k] <= 4 then rises := rises + 1; last_rise := t[j]; exit; end if;
              k := k - 1;
            end loop;
          end if;
        end loop;
        kind := case when q75 >= 8 or top >= 10.5 or rises >= 2 then 'drive'
                     when q75 < 3.6 then 'run'
                     else 'cycle' end;
        if kind <> 'drive' and dur < 90 then kind := kind || '?'; end if;
      end if;
    elsif cardinality(rk) > 0 and rk[cardinality(rk)] = 'drive'
          and (select percentile_cont(0.8) within group (order by x) from unnest(sp[os[i] + 1:oe[i]]) x where x >= 0.5) > 2.6 then
      kind := null; -- stop-and-go traffic: still in the car
    else
      -- a walk: some ground covered at walking pace. Longer when wheels follow
      kind := case when i = 1 and cardinality(os) > 1 and met >= 60 and dur >= 45 then 'walk'
                   when i = cardinality(os) and met >= 70 and dur >= 70 then 'walk'
                   when met >= 120 and dur >= 100 then 'walk' end;
    end if;
    if kind is null then
      if cardinality(rs) > 0 then re[cardinality(re)] := oe[i]; end if;
      continue;
    end if;
    -- not long enough to tell a bike from a car: go with what they were already in
    if right(kind, 1) = '?' and cardinality(rk) > 0 and rk[cardinality(rk)] in ('cycle', 'drive') then kind := rk[cardinality(rk)]; end if;
    if kind = 'drive' and cardinality(rk) > 0 and right(rk[cardinality(rk)], 1) = '?' then rk[cardinality(rk)] := 'drive'; end if;
    kind := rtrim(kind, '?') || case when right(kind, 1) = '?' then '?' else '' end;
    if cardinality(rk) > 0 and rtrim(rk[cardinality(rk)], '?') = rtrim(kind, '?') then
      re[cardinality(re)] := oe[i]; rk[cardinality(rk)] := kind;
    else
      rs := rs || (case when cardinality(rs) = 0 then 1 else os[i] end); re := re || oe[i]; rk := rk || kind;
    end if;
  end loop;

  if cardinality(rs) = 0 then
    select percentile_cont(0.75) within group (order by x) into q75 from unnest(v) x where x >= 0.5;
    return query select p_from, p_to, case when coalesce(q75, 0) >= 8 then 'drive' when q75 >= 3.6 then 'cycle' when q75 >= 2.4 then 'run' else 'walk' end;
    return;
  end if;
  for i in 1..cardinality(rs) loop
    leg_from := case when i = 1 then p_from else to_timestamp(t[rs[i]]) end;
    leg_to := case when i = cardinality(rs) then p_to else to_timestamp(t[rs[i + 1]]) end;
    mode := rtrim(rk[i], '?');
    return next;
  end loop;
end $$;

-- A finished journey that was really several (walked, then drove) becomes one row per leg.
create or replace function public.trip_split(p_trip uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t trips%rowtype; l record; first boolean := true; many boolean;
  met double precision; fastest real; a record; z record; pax uuid[];
begin
  select * into t from trips where id = p_trip;
  if t.id is null or t.ended_at is null or t.mode = 'fly' then return; end if;
  if (select count(*) from location_history where user_id = t.user_id and recorded_at between t.started_at and t.ended_at) < 3 then return; end if;
  many := (select count(*) from journey_legs(t.user_id, t.started_at, t.ended_at)) > 1;
  for l in select * from journey_legs(t.user_id, t.started_at, t.ended_at) order by leg_from loop
    select sum(d), percentile_cont(0.97) within group (order by speed) into met, fastest from (
      select speed, distance_m(lat, lng, lag(lat) over w, lag(lng) over w) d from location_history
      where user_id = t.user_id and recorded_at between l.leg_from and l.leg_to and coalesce(accuracy, 0) <= 40
      window w as (order by recorded_at)) x;
    if many and coalesce(met, 0) < (case when l.mode = 'walk' then 60 else 150 end) then continue; end if;
    select lat, lng into a from location_history where user_id = t.user_id and recorded_at >= l.leg_from order by recorded_at limit 1;
    select lat, lng into z from location_history where user_id = t.user_id and recorded_at <= l.leg_to order by recorded_at desc limit 1;
    select coalesce(array_agg(distinct b.user_id), '{}') into pax
    from circle_members x join circle_members b on b.circle_id = x.circle_id and b.user_id <> x.user_id
    where x.user_id = t.user_id and travelled_together(t.user_id, b.user_id, l.leg_from, l.leg_to);
    if first then
      update trips set started_at = l.leg_from, ended_at = l.leg_to, mode = l.mode, passengers = pax, rail = t.rail and l.mode = 'drive',
        max_speed = coalesce(fastest, t.max_speed), distance_m = case when many then met else t.distance_m end,
        start_lat = case when many then a.lat else t.start_lat end, start_lng = case when many then a.lng else t.start_lng end,
        end_lat = case when many then z.lat else t.end_lat end, end_lng = case when many then z.lng else t.end_lng end
      where id = t.id;
      first := false;
    else
      insert into trips (user_id, status, started_at, ended_at, start_lat, start_lng, end_lat, end_lng, distance_m, max_speed, passengers, mode, rail)
      values (t.user_id, 'done', l.leg_from, l.leg_to, a.lat, a.lng, z.lat, z.lng, met, coalesce(fastest, 0), pax, l.mode, t.rail and l.mode = 'drive');
    end if;
  end loop;
end $$;

-- After each upload: what is this person doing now? Switching from one to another closes the old leg and opens a new one.
create or replace function public.legs_live(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  t trips%rowtype; ms motion_state%rowtype; me member_locations%rowtype;
  l record; n int; nid uuid; since timestamptz;
begin
  select * into ms from motion_state where user_id = p_user for update;
  if ms.active_trip is null or coalesce((select in_air from flight_state where user_id = p_user), false) then return; end if;
  select * into t from trips where id = ms.active_trip;
  select * into me from member_locations where user_id = p_user;
  if t.id is null or me.updated_at is null or me.updated_at <= t.started_at then return; end if;
  since := greatest(t.started_at, me.updated_at - interval '30 minutes');
  select count(*) into n from journey_legs(p_user, since, me.updated_at);
  select * into l from journey_legs(p_user, since, me.updated_at) order by leg_from desc limit 1;

  if n > 1 and l.leg_from > t.started_at then
    update trips set status = 'done', ended_at = l.leg_from where id = t.id;
    perform trip_split(t.id);
    insert into trips (user_id, started_at, start_lat, start_lng, end_lat, end_lng, distance_m, max_speed, mode)
    select p_user, l.leg_from, h.lat, h.lng, me.lat, me.lng,
      coalesce((select sum(d) from (select distance_m(lat, lng, lag(lat) over w, lag(lng) over w) d from location_history
        where user_id = p_user and recorded_at between l.leg_from and me.updated_at and coalesce(accuracy, 0) <= 40 window w as (order by recorded_at)) x), 0),
      coalesce(me.speed, 0), l.mode
    from location_history h where h.user_id = p_user and h.recorded_at >= l.leg_from order by h.recorded_at limit 1
    returning id into nid;
    update motion_state set active_trip = nid, drive_notified = false where user_id = p_user;
    ms.drive_notified := false;
  else
    update trips set mode = l.mode where id = t.id and mode is distinct from l.mode;
  end if;

  if me.activity is distinct from mode_activity(l.mode) then
    update member_locations set activity = mode_activity(l.mode), is_driving = l.mode = 'drive' where user_id = p_user;
  end if;
  if l.mode = 'drive' and not ms.drive_notified then
    update motion_state set drive_notified = true where user_id = p_user;
    perform notify_drive_start(p_user);
  end if;
end $$;

create or replace function public.finish_trip(p_user uuid, p_lat double precision, p_lng double precision, p_end timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare
  t trips%rowtype;
  final_mode text;
begin
  select tr.* into t from trips tr join motion_state m on m.active_trip = tr.id where m.user_id = p_user;
  update motion_state set active_trip = null, drive_notified = false where user_id = p_user;
  if t.id is null then return; end if;

  select mode into final_mode from journey_legs(p_user, t.started_at, p_end) order by leg_to - leg_from desc limit 1;
  if p_end - t.started_at < make_interval(secs => fh_setting('min_trip_sec'))
     or t.distance_m < (case when final_mode in ('walk', 'run') then fh_setting('min_walk_m') else fh_setting('min_trip_m') end) then
    -- the last bit of a longer outing (parked, walked to the door) still counts; anything else that short is noise
    if t.distance_m < 60 or not exists (select 1 from trips where user_id = p_user and id <> t.id and ended_at = t.started_at) then
      delete from trips where id = t.id;
      return;
    end if;
  end if;

  update trips set status = 'done', ended_at = p_end, mode = coalesce(final_mode, mode),
                   end_lat = coalesce(p_lat, end_lat), end_lng = coalesce(p_lng, end_lng)
  where id = t.id;
  perform trip_split(t.id);
end $$;

-- process_point keeps the leg's label between uploads; legs_live is what decides it
do $do$
declare src text; was text;
begin
  select pg_get_functiondef(oid) into src from pg_proc where proname = 'process_point' and pronamespace = 'public'::regnamespace;
  was := src;
  src := regexp_replace(src, 'live_mode := journey_mode\(.*?\);\s*update trips set mode = journey_mode\(.*?\) where id = t\.id;', 'live_mode := t.mode;');
  src := regexp_replace(src, 'if live_mode = ''drive'' and not ms\.drive_notified then.*?end if;', '');
  src := replace(src, 'drive_notified = (t.mode = ''drive'')', 'drive_notified = false');
  src := regexp_replace(src, 'if t\.mode = ''drive'' then perform notify_drive_start\(p_user\); end if;', '');
  if position('notify_drive_start' in src) > 0 or position('live_mode := t.mode;' in src) = 0 or position('drive_notified = (' in src) > 0 then
    raise exception 'process_point has changed: update this migration';
  end if;
  execute src;

  select pg_get_functiondef(oid) into src from pg_proc where proname = 'report_locations' and pronamespace = 'public'::regnamespace;
  was := src;
  src := replace(src, '      perform ride_update(uid, prev_at);', E'      perform legs_live(uid);\n      perform ride_update(uid, prev_at);');
  if src = was then raise exception 'report_locations has changed: update this migration'; end if;
  execute src;
end $do$;

revoke execute on function public.journey_legs(uuid, timestamptz, timestamptz), public.trip_split(uuid), public.legs_live(uuid),
  public.finish_trip(uuid, double precision, double precision, timestamptz) from public, anon, authenticated;

-- put right the journeys already saved
do $$ declare r record; begin
  for r in select id from trips where status = 'done' and mode <> 'fly' loop perform trip_split(r.id); end loop;
end $$;
