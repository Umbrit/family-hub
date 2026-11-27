-- =============================================================================
-- Family Hub — complete backend schema (Supabase / Postgres)
--
-- Everything that matters runs here, server side:
--   * location ingestion (batched from the phone's background task)
--   * place arrive/leave detection for UNLIMITED places (no OS geofence limits)
--   * drive detection + trip history (with passengers)
--   * smart grouped alerts: people who arrive/leave together, or who travel in
--     the same car, are never notified about each other; everyone else gets ONE
--     combined alert ("Mom & Dad arrived at Home").
--   * SOS, check-ins, pings, chat, shared lists, low-battery alerts
--   * push delivery through the Expo push service (pg_net)
-- =============================================================================

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- -----------------------------------------------------------------------------
-- Tunables
-- -----------------------------------------------------------------------------
create or replace function public.fh_setting(key text) returns double precision
language sql immutable as $$
  select case key
    when 'drive_start_speed'     then 6.7    -- m/s (~15 mph) starts a drive
    when 'moving_speed'          then 2.0    -- m/s, still "moving"
    when 'drive_end_idle_sec'    then 240    -- stationary this long ends a drive
    when 'min_trip_m'            then 500    -- shorter "trips" are discarded as noise
    when 'max_accuracy_m'        then 200    -- worse fixes never trigger place events
    when 'exit_buffer_m'         then 75     -- hysteresis so GPS drift doesn't flap
    when 'group_window_sec'      then 120    -- same place + same direction within this = together
    when 'settle_sec'            then 60     -- wait this long before sending so groups can form
    when 'max_hold_sec'          then 240    -- never hold an alert longer than this
    when 'cotravel_dist_m'       then 200    -- two phones this close at the same time = together
    when 'cotravel_dt_sec'       then 90
    when 'cotravel_lookback_sec' then 900
    when 'low_battery'           then 0.15
  end
$$;

create or replace function public.distance_m(lat1 double precision, lng1 double precision,
                                             lat2 double precision, lng2 double precision)
returns double precision language sql immutable parallel safe as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)
  ))
$$;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Family member' check (char_length(display_name) between 1 and 40),
  avatar_color text not null default '#6C5CE7',
  sharing_paused boolean not null default false,
  notify_low_battery boolean not null default true,
  notify_chat boolean not null default true,
  notify_drives boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.push_tokens (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text,
  updated_at timestamptz not null default now()
);
create index on public.push_tokens(user_id);

create table public.circles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 40),
  invite_code text not null unique,
  invite_expires_at timestamptz not null default now() + interval '7 days',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.circle_members (
  circle_id uuid not null references public.circles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (circle_id, user_id)
);
create index on public.circle_members(user_id);
-- failed join attempts, for brute-force protection on 6-digit codes
create table public.join_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  at timestamptz not null default now()
);
create index on public.join_attempts(user_id, at);

create table public.member_locations (
  user_id uuid primary key references auth.users(id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  accuracy real,
  speed real,
  heading real,
  battery real,
  is_charging boolean,
  is_driving boolean not null default false,
  place_id uuid,
  updated_at timestamptz not null
);

create table public.location_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  lat double precision not null,
  lng double precision not null,
  accuracy real,
  speed real,
  recorded_at timestamptz not null
);
create index on public.location_history(user_id, recorded_at);

create table public.places (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  icon text not null default 'home',
  lat double precision not null,
  lng double precision not null,
  radius real not null default 150 check (radius between 50 and 5000),
  address text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.places(circle_id);

-- missing row = alerts ON (unlimited, free)
create table public.place_alert_prefs (
  user_id uuid not null references auth.users(id) on delete cascade,
  place_id uuid not null references public.places(id) on delete cascade,
  subject_id uuid not null references auth.users(id) on delete cascade,
  notify_arrive boolean not null default true,
  notify_leave boolean not null default true,
  primary key (user_id, place_id, subject_id)
);

create table public.member_place_state (
  user_id uuid not null references auth.users(id) on delete cascade,
  place_id uuid not null references public.places(id) on delete cascade,
  inside boolean not null,
  changed_at timestamptz not null,
  primary key (user_id, place_id)
);

create table public.place_events (
  id uuid primary key default gen_random_uuid(),
  place_id uuid not null references public.places(id) on delete cascade,
  circle_id uuid not null references public.circles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  event_type text not null check (event_type in ('arrive', 'leave')),
  occurred_at timestamptz not null,
  lat double precision,
  lng double precision,
  status text not null default 'pending' check (status in ('pending', 'sent', 'suppressed')),
  group_id uuid,
  companions uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.place_events(status, created_at);
create index on public.place_events(circle_id, occurred_at desc);

-- "B was in A's car, B's own arrival must stay silent"
create table public.alert_suppressions (
  user_id uuid not null references auth.users(id) on delete cascade,
  place_id uuid not null references public.places(id) on delete cascade,
  event_type text not null,
  until timestamptz not null,
  primary key (user_id, place_id, event_type)
);

create table public.motion_state (
  user_id uuid primary key references auth.users(id) on delete cascade,
  active_trip uuid,
  last_moving_at timestamptz
);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'done')),
  started_at timestamptz not null,
  ended_at timestamptz,
  start_lat double precision, start_lng double precision,
  end_lat double precision, end_lng double precision,
  distance_m double precision not null default 0,
  max_speed real not null default 0,
  passengers uuid[] not null default '{}',
  created_at timestamptz not null default now()
);
create index on public.trips(user_id, started_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  kind text not null default 'text' check (kind in ('text', 'checkin', 'sos', 'system')),
  body text not null check (char_length(body) between 1 and 2000),
  lat double precision,
  lng double precision,
  created_at timestamptz not null default now()
);
create index on public.messages(circle_id, created_at desc);

create table public.lists (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 60),
  emoji text not null default '🛒',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.lists(circle_id);

create table public.list_items (
  id uuid primary key default gen_random_uuid(),
  list_id uuid not null references public.lists(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 200),
  done boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  done_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.list_items(list_id);

-- in-app activity feed (also the source of every push)
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  circle_id uuid references public.circles(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  data jsonb not null default '{}',
  read boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create index on public.notifications(user_id, created_at desc);

-- crash reports from the app (insert-only from clients; read by the developer)
create table public.client_errors (
  id bigint generated always as identity primary key,
  user_id uuid default auth.uid(),
  message text not null check (char_length(message) <= 2000),
  stack text check (char_length(stack) <= 8000),
  context jsonb not null default '{}',
  app_version text,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Membership helpers (security definer => no RLS recursion)
-- -----------------------------------------------------------------------------
create or replace function public.is_circle_member(p_circle uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = p_circle and user_id = auth.uid())
$$;

create or replace function public.is_circle_admin(p_circle uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members where circle_id = p_circle and user_id = auth.uid() and role = 'admin')
$$;

create or replace function public.shares_circle(p_other uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select p_other = auth.uid() or exists (
    select 1 from circle_members a join circle_members b on a.circle_id = b.circle_id
    where a.user_id = auth.uid() and b.user_id = p_other)
$$;

-- -----------------------------------------------------------------------------
-- New user => profile
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  colors text[] := array['#6C5CE7','#00B894','#E17055','#0984E3','#E84393','#FDCB6E','#00CEC9','#D63031'];
begin
  insert into profiles (id, display_name, avatar_color)
  values (new.id,
          coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), split_part(new.email, '@', 1), 'Family member'),
          colors[1 + floor(random() * array_length(colors, 1))::int])
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
for each row execute function public.handle_new_user();

-- -----------------------------------------------------------------------------
-- Push delivery
-- -----------------------------------------------------------------------------
create or replace function public.notify_users(p_users uuid[], p_circle uuid, p_kind text,
                                               p_title text, p_body text, p_data jsonb default '{}',
                                               p_urgent boolean default false)
returns void language plpgsql security definer set search_path = public as $$
declare
  msgs jsonb;
begin
  if p_users is null or cardinality(p_users) = 0 then return; end if;

  insert into notifications (user_id, circle_id, kind, title, body, data)
  select u, p_circle, p_kind, p_title, p_body, p_data from unnest(p_users) u;

  select jsonb_agg(jsonb_build_object(
           'to', t.token, 'title', p_title, 'body', p_body,
           'data', p_data || jsonb_build_object('kind', p_kind, 'circle_id', p_circle),
           'sound', 'default', 'priority', 'high',
           'channelId', case when p_urgent then 'sos' else 'alerts' end,
           'interruptionLevel', case when p_urgent then 'critical' else 'active' end))
    into msgs
  from push_tokens t where t.user_id = any(p_users);

  if msgs is null then return; end if;
  begin
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      body := msgs,
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb);
  exception when others then
    raise warning 'push send failed: %', sqlerrm;
  end;
end $$;

create or replace function public.join_names(p_users uuid[]) returns text
language sql stable security definer set search_path = public as $$
  with n as (
    select p.display_name, row_number() over (order by p.display_name, p.id) i, count(*) over () c
    from profiles p where p.id = any(p_users))
  select case max(c)
    when 1 then max(display_name)
    else string_agg(display_name, ', ' order by i) filter (where i < c) || ' & ' || max(display_name) filter (where i = c)
  end from n
$$;

-- -----------------------------------------------------------------------------
-- Co-travel detection
-- Of A's samples in the window (moving ones only, so two people merely sitting
-- in the same house are not "travelling together"), how many have a B sample
-- within cotravel_dt_sec and cotravel_dist_m?
-- -----------------------------------------------------------------------------
create or replace function public.travel_match(p_a uuid, p_b uuid, p_from timestamptz, p_to timestamptz,
                                               p_moving_only boolean default true)
returns table(total int, matched int)
language sql stable security definer set search_path = public as $$
  -- B's position is interpolated to the exact moment of each A fix, so phones
  -- that sample at different times (e.g. every 30 s at highway speed, where
  -- raw fixes can be ~450 m apart) still match when they are in the same car.
  with pairs as (
    select a.lat, a.lng, a.speed, a.recorded_at,
           p.lat plat, p.lng plng, p.recorded_at pt,
           n.lat nlat, n.lng nlng, n.recorded_at nt
    from location_history a
    left join lateral (
      select b.lat, b.lng, b.recorded_at from location_history b
      where b.user_id = p_b and b.recorded_at <= a.recorded_at
        and b.recorded_at >= a.recorded_at - make_interval(secs => fh_setting('cotravel_dt_sec'))
      order by b.recorded_at desc limit 1) p on true
    left join lateral (
      select b.lat, b.lng, b.recorded_at from location_history b
      where b.user_id = p_b and b.recorded_at >= a.recorded_at
        and b.recorded_at <= a.recorded_at + make_interval(secs => fh_setting('cotravel_dt_sec'))
      order by b.recorded_at asc limit 1) n on true
    where a.user_id = p_a and a.recorded_at between p_from and p_to
      and (not p_moving_only or coalesce(a.speed, 0) >= fh_setting('moving_speed'))
  ), est as (
    select *,
      case
        when pt is not null and nt is not null then
          distance_m(lat, lng,
            plat + (nlat - plat) * coalesce(extract(epoch from recorded_at - pt) / nullif(extract(epoch from nt - pt), 0), 0),
            plng + (nlng - plng) * coalesce(extract(epoch from recorded_at - pt) / nullif(extract(epoch from nt - pt), 0), 0))
        when pt is not null then
          distance_m(lat, lng, plat, plng) - least(coalesce(speed, 0) * extract(epoch from recorded_at - pt), 400)
        when nt is not null then
          distance_m(lat, lng, nlat, nlng) - least(coalesce(speed, 0) * extract(epoch from nt - recorded_at), 400)
      end as gap
    from pairs
  )
  select count(*)::int, count(*) filter (where gap <= fh_setting('cotravel_dist_m'))::int from est
$$;

create or replace function public.travelled_together(p_a uuid, p_b uuid, p_from timestamptz, p_to timestamptz)
returns boolean language sql stable as $$
  select (m.matched >= 2 and m.matched::float / greatest(m.total, 1) >= 0.6)
  from travel_match(p_a, p_b, p_from, p_to) m
$$;

-- -----------------------------------------------------------------------------
-- Location ingestion
-- -----------------------------------------------------------------------------
create or replace function public.process_point(p_user uuid, p_lat double precision, p_lng double precision,
                                                p_acc real, p_speed real, p_heading real, p_t timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  prev member_locations%rowtype;
  ms motion_state%rowtype;
  spd real := p_speed;
  step double precision := 0;
  driving boolean := false;
  cur_place uuid;
  pl record;
  st member_place_state%rowtype;
  d double precision;
  now_inside boolean;
  good_fix boolean := coalesce(p_acc, 0) <= fh_setting('max_accuracy_m');
  t record;
  has_prev boolean;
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

  insert into location_history (user_id, lat, lng, accuracy, speed, recorded_at)
  values (p_user, p_lat, p_lng, p_acc, spd, p_t);

  -- ---- drive / trip state machine ----
  insert into motion_state (user_id) values (p_user) on conflict do nothing;
  select * into ms from motion_state where user_id = p_user for update;

  if ms.active_trip is not null then
    if good_fix and coalesce(p_acc, 0) <= 100 then
      update trips set distance_m = distance_m + step, max_speed = greatest(max_speed, spd),
                       end_lat = p_lat, end_lng = p_lng
      where id = ms.active_trip;
    end if;
    if spd >= fh_setting('moving_speed') then
      update motion_state set last_moving_at = p_t where user_id = p_user;
      driving := true;
    elsif p_t - ms.last_moving_at >= make_interval(secs => fh_setting('drive_end_idle_sec')) then
      perform finish_trip(p_user, p_lat, p_lng, ms.last_moving_at);
    else
      driving := true;
    end if;
  elsif spd >= fh_setting('drive_start_speed') and good_fix then
    insert into trips (user_id, started_at, start_lat, start_lng, end_lat, end_lng, distance_m, max_speed)
    values (p_user, coalesce(prev.updated_at, p_t), coalesce(prev.lat, p_lat), coalesce(prev.lng, p_lng),
            p_lat, p_lng, step, spd)
    returning * into t;
    update motion_state set active_trip = t.id, last_moving_at = p_t where user_id = p_user;
    driving := true;
    if exists (select 1 from profiles where id = p_user) then
      perform notify_drive_start(p_user);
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

  insert into member_locations (user_id, lat, lng, accuracy, speed, heading, is_driving, place_id, updated_at)
  values (p_user, p_lat, p_lng, p_acc, spd, p_heading, driving, cur_place, p_t)
  on conflict (user_id) do update set
    lat = excluded.lat, lng = excluded.lng, accuracy = excluded.accuracy, speed = excluded.speed,
    heading = excluded.heading, is_driving = excluded.is_driving, place_id = excluded.place_id,
    updated_at = excluded.updated_at;
end $$;

create or replace function public.finish_trip(p_user uuid, p_lat double precision, p_lng double precision,
                                              p_end timestamptz)
returns void language plpgsql security definer set search_path = public as $$
declare
  t trips%rowtype;
  pax uuid[];
begin
  select tr.* into t from trips tr join motion_state m on m.active_trip = tr.id where m.user_id = p_user;
  update motion_state set active_trip = null where user_id = p_user;
  if t.id is null then return; end if;

  if t.distance_m < fh_setting('min_trip_m') then
    delete from trips where id = t.id;
    return;
  end if;

  select coalesce(array_agg(distinct cm2.user_id), '{}') into pax
  from circle_members cm1 join circle_members cm2 on cm1.circle_id = cm2.circle_id
  where cm1.user_id = p_user and cm2.user_id <> p_user
    and travelled_together(p_user, cm2.user_id, t.started_at, p_end);

  update trips set status = 'done', ended_at = p_end,
                   end_lat = coalesce(p_lat, end_lat), end_lng = coalesce(p_lng, end_lng), passengers = pax
  where id = t.id;
end $$;

create or replace function public.notify_drive_start(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  for c in select distinct cm.circle_id from circle_members cm where cm.user_id = p_user loop
    perform notify_users(
      array(select cm.user_id from circle_members cm join profiles p on p.id = cm.user_id
            where cm.circle_id = c.circle_id and cm.user_id <> p_user and p.notify_drives),
      c.circle_id, 'drive', 'Drive started', join_names(array[p_user]) || ' started driving',
      jsonb_build_object('user_id', p_user));
  end loop;
end $$;

-- Main RPC called by the phone (foreground + background task).
-- p_points: [{lat, lng, accuracy, speed, heading, t (ms since epoch)}, ...]
create or replace function public.report_locations(p_points jsonb, p_battery real default null,
                                                   p_charging boolean default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  pt jsonb;
  old_batt real;
  n int := 0;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if (select sharing_paused from profiles where id = uid) then
    return jsonb_build_object('accepted', 0, 'paused', true);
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

  return jsonb_build_object('accepted', n, 'paused', false);
end $$;

create or replace function public.notify_low_battery(p_user uuid, p_level real) returns void
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  for c in select distinct circle_id from circle_members where user_id = p_user loop
    perform notify_users(
      array(select cm.user_id from circle_members cm join profiles p on p.id = cm.user_id
            where cm.circle_id = c.circle_id and cm.user_id <> p_user and p.notify_low_battery),
      c.circle_id, 'battery', 'Low battery',
      join_names(array[p_user]) || '''s phone is at ' || round(p_level * 100) || '%',
      jsonb_build_object('user_id', p_user));
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Smart grouped place alerts (runs every 30 s via pg_cron)
--
-- 1. Hold each new arrive/leave event for settle_sec so companions' phones can
--    report too.
-- 2. Group: same place + same direction within group_window_sec, plus anyone
--    who has been travelling with them (same car), even if their phone lags.
-- 3. Send ONE alert to everyone in the circle EXCEPT the group itself.
--    E.g. Dad is home; Mom & Ava arrive together -> only Dad is told,
--    "Mom & Ava arrived at Home". Mom and Ava are never told about each other.
-- 4. Companions whose phones haven't reported yet are muted for that place
--    for 15 minutes, so their late arrival never triggers a duplicate.
-- -----------------------------------------------------------------------------
create or replace function public.flush_place_events() returns int
language plpgsql security definer set search_path = public as $$
declare
  e place_events%rowtype;
  grp uuid[];
  comp uuid[];
  everyone uuid[];
  recipients uuid[];
  pl places%rowtype;
  gid uuid;
  sent int := 0;
  oldest timestamptz;
  newest timestamptz;
  title text;
  body text;
begin
  for e in
    select * from place_events
    where status = 'pending' and created_at <= now() - make_interval(secs => fh_setting('settle_sec'))
    order by occurred_at
  loop
    -- may already have been consumed by an earlier group in this run
    if (select status from place_events where id = e.id) <> 'pending' then continue; end if;

    -- muted because this person was a passenger of an alert already sent
    if exists (select 1 from alert_suppressions s
               where s.user_id = e.user_id and s.place_id = e.place_id and s.event_type = e.event_type
                 and s.until > now()) then
      update place_events set status = 'suppressed' where id = e.id;
      continue;
    end if;

    -- people travelling with e.user (same car / walking together)
    select coalesce(array_agg(cm.user_id), '{}') into comp
    from circle_members cm
    where cm.circle_id = e.circle_id and cm.user_id <> e.user_id
      and travelled_together(e.user_id, cm.user_id,
                             e.occurred_at - make_interval(secs => fh_setting('cotravel_lookback_sec')),
                             e.occurred_at + interval '2 minutes');

    -- pending events that belong in the same group
    select coalesce(array_agg(distinct pe.user_id), '{}'),
           min(pe.created_at), max(pe.created_at)
      into grp, oldest, newest
    from place_events pe
    where pe.status = 'pending' and pe.place_id = e.place_id and pe.event_type = e.event_type
      and (abs(extract(epoch from pe.occurred_at - e.occurred_at)) <= fh_setting('group_window_sec')
           or (pe.user_id = any(comp) and abs(extract(epoch from pe.occurred_at - e.occurred_at)) <= 900));

    -- a group member just reported: give the group a moment to settle
    if newest > now() - make_interval(secs => fh_setting('settle_sec'))
       and oldest > now() - make_interval(secs => fh_setting('max_hold_sec')) then
      continue;
    end if;

    everyone := array(select distinct u from unnest(array_prepend(e.user_id, grp || comp)) u);
    gid := gen_random_uuid();

    update place_events pe set status = 'sent', group_id = gid, companions = everyone
    where pe.status = 'pending' and pe.place_id = e.place_id and pe.event_type = e.event_type
      and pe.user_id = any(everyone)
      and abs(extract(epoch from pe.occurred_at - e.occurred_at)) <= 900;

    -- companions without their own event yet: mute their upcoming duplicate
    insert into alert_suppressions (user_id, place_id, event_type, until)
    select u, e.place_id, e.event_type, now() + interval '15 minutes'
    from unnest(everyone) u
    where not exists (select 1 from place_events x where x.group_id = gid and x.user_id = u)
    on conflict (user_id, place_id, event_type) do update set until = excluded.until;

    select * into pl from places where id = e.place_id;

    -- everyone in the circle who is NOT part of the group, honouring per-person/per-place prefs
    recipients := array(
      select cm.user_id from circle_members cm
      where cm.circle_id = e.circle_id and not (cm.user_id = any(everyone))
        and exists (
          select 1 from unnest(everyone) s
          where not exists (
            select 1 from place_alert_prefs ap
            where ap.user_id = cm.user_id and ap.place_id = e.place_id and ap.subject_id = s
              and ((e.event_type = 'arrive' and not ap.notify_arrive) or
                   (e.event_type = 'leave' and not ap.notify_leave)))));

    title := pl.name;
    body := join_names(everyone) || case e.event_type when 'arrive' then ' arrived at ' else ' left ' end || pl.name;
    if cardinality(everyone) > 1 then
      body := body || ' together';
    end if;

    perform notify_users(recipients, e.circle_id, 'place', title, body,
                         jsonb_build_object('place_id', pl.id, 'users', to_jsonb(everyone),
                                            'event', e.event_type));
    sent := sent + 1;
  end loop;

  delete from alert_suppressions where until < now();
  return sent;
end $$;

create or replace function public.close_stale_trips() returns void
language plpgsql security definer set search_path = public as $$
declare m record;
begin
  for m in
    select ms.user_id, ml.lat, ml.lng, ms.last_moving_at from motion_state ms
    left join member_locations ml on ml.user_id = ms.user_id
    where ms.active_trip is not null
      and ms.last_moving_at < now() - make_interval(secs => fh_setting('drive_end_idle_sec') + 120)
  loop
    perform finish_trip(m.user_id, m.lat, m.lng, m.last_moving_at);
    update member_locations set is_driving = false where user_id = m.user_id;
  end loop;
end $$;

create or replace function public.prune_old_data() returns void
language sql security definer set search_path = public as $$
  delete from location_history where recorded_at < now() - interval '30 days';
  delete from place_events where created_at < now() - interval '30 days';
  delete from notifications where created_at < now() - interval '30 days';
  delete from trips where started_at < now() - interval '90 days';
  delete from join_attempts where at < now() - interval '1 day';
  delete from client_errors where created_at < now() - interval '60 days';
$$;

-- -----------------------------------------------------------------------------
-- Circles
-- -----------------------------------------------------------------------------
create or replace function public.gen_invite_code() returns text
language plpgsql as $$
declare
  code text;
begin
  loop
    code := lpad((floor(random() * 1000000))::int::text, 6, '0');
    exit when not exists (select 1 from circles where invite_code = code);
  end loop;
  return code;
end $$;

create or replace function public.create_circle(p_name text) returns public.circles
language plpgsql security definer set search_path = public as $$
declare c circles%rowtype;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  insert into circles (name, invite_code, created_by) values (trim(p_name), gen_invite_code(), auth.uid())
  returning * into c;
  insert into circle_members (circle_id, user_id, role) values (c.id, auth.uid(), 'admin');
  return c;
end $$;

-- Returns the circle, or NULL when the code is wrong/expired (so the failed
-- attempt is recorded rather than rolled back by an exception).
create or replace function public.join_circle(p_code text) returns public.circles
language plpgsql security definer set search_path = public as $$
declare
  c circles%rowtype;
  code text := regexp_replace(coalesce(p_code, ''), '[^0-9]', '', 'g');
  already boolean;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if (select count(*) from join_attempts where user_id = auth.uid() and at > now() - interval '1 hour') >= 10 then
    raise exception 'Too many wrong codes. Please wait an hour and try again.';
  end if;
  select * into c from circles where invite_code = code and invite_expires_at > now();
  if not found then
    insert into join_attempts (user_id) values (auth.uid());
    return null;
  end if;
  already := exists (select 1 from circle_members where circle_id = c.id and user_id = auth.uid());
  if not already then
    insert into circle_members (circle_id, user_id) values (c.id, auth.uid());
    insert into messages (circle_id, user_id, kind, body)
    values (c.id, auth.uid(), 'system', join_names(array[auth.uid()]) || ' joined the circle');
    perform notify_users(
      array(select user_id from circle_members where circle_id = c.id and user_id <> auth.uid()),
      c.id, 'join', c.name, join_names(array[auth.uid()]) || ' joined ' || c.name || ' 🎉',
      jsonb_build_object('user_id', auth.uid()));
  end if;
  return c;
end $$;

-- Current invite code for a circle; issues a fresh one when it has expired.
create or replace function public.get_invite(p_circle uuid)
returns table(code text, expires_at timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not is_circle_member(p_circle) then raise exception 'not a member'; end if;
  update circles set invite_code = gen_invite_code(), invite_expires_at = now() + interval '7 days'
  where id = p_circle and invite_expires_at < now() + interval '1 day';
  return query select c.invite_code, c.invite_expires_at from circles c where c.id = p_circle;
end $$;

create or replace function public.leave_circle(p_circle uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from circle_members where circle_id = p_circle and user_id = auth.uid();
  delete from member_place_state s using places p
  where s.place_id = p.id and p.circle_id = p_circle and s.user_id = auth.uid();
  if not exists (select 1 from circle_members where circle_id = p_circle) then
    delete from circles where id = p_circle;
  elsif not exists (select 1 from circle_members where circle_id = p_circle and role = 'admin') then
    update circle_members set role = 'admin'
    where (circle_id, user_id) = (select circle_id, user_id from circle_members
                                  where circle_id = p_circle order by joined_at limit 1);
  end if;
end $$;

create or replace function public.remove_member(p_circle uuid, p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_circle_admin(p_circle) then raise exception 'Only circle admins can remove members'; end if;
  if p_user = auth.uid() then raise exception 'Use leave_circle to leave'; end if;
  delete from circle_members where circle_id = p_circle and user_id = p_user;
end $$;

create or replace function public.regenerate_invite_code(p_circle uuid) returns text
language plpgsql security definer set search_path = public as $$
declare code text := gen_invite_code();
begin
  if not is_circle_member(p_circle) then raise exception 'not a member'; end if;
  update circles set invite_code = code, invite_expires_at = now() + interval '7 days' where id = p_circle;
  return code;
end $$;

-- -----------------------------------------------------------------------------
-- Safety: SOS, check-in, ping
-- -----------------------------------------------------------------------------
create or replace function public.send_sos(p_lat double precision, p_lng double precision, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c record; who text := join_names(array[auth.uid()]);
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  for c in select circle_id from circle_members where user_id = auth.uid() loop
    insert into messages (circle_id, user_id, kind, body, lat, lng)
    values (c.circle_id, auth.uid(), 'sos', coalesce(nullif(trim(p_note), ''), who || ' needs help!'), p_lat, p_lng);
    perform notify_users(
      array(select user_id from circle_members where circle_id = c.circle_id and user_id <> auth.uid()),
      c.circle_id, 'sos', '🚨 SOS from ' || who,
      coalesce(nullif(trim(p_note), ''), who || ' needs help! Tap to see their location.'),
      jsonb_build_object('user_id', auth.uid(), 'lat', p_lat, 'lng', p_lng), true);
  end loop;
end $$;

create or replace function public.check_in(p_circle uuid, p_lat double precision, p_lng double precision,
                                           p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare who text := join_names(array[auth.uid()]); txt text;
begin
  if not is_circle_member(p_circle) then raise exception 'not a member'; end if;
  txt := coalesce(nullif(trim(p_note), ''), who || ' checked in — all good 👍');
  insert into messages (circle_id, user_id, kind, body, lat, lng) values (p_circle, auth.uid(), 'checkin', txt, p_lat, p_lng);
  perform notify_users(
    array(select user_id from circle_members where circle_id = p_circle and user_id <> auth.uid()),
    p_circle, 'checkin', who || ' checked in', txt,
    jsonb_build_object('user_id', auth.uid(), 'lat', p_lat, 'lng', p_lng));
end $$;

create or replace function public.ping_member(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if not shares_circle(p_user) or p_user = auth.uid() then raise exception 'not allowed'; end if;
  select a.circle_id into c from circle_members a join circle_members b on a.circle_id = b.circle_id
  where a.user_id = auth.uid() and b.user_id = p_user limit 1;
  perform notify_users(array[p_user], c, 'ping', join_names(array[auth.uid()]) || ' is checking on you',
                       'Tap to check in and share where you are.', jsonb_build_object('user_id', auth.uid()));
end $$;

-- chat push
create or replace function public.on_message_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'text' then
    perform notify_users(
      array(select cm.user_id from circle_members cm join profiles p on p.id = cm.user_id
            where cm.circle_id = new.circle_id and cm.user_id <> new.user_id and p.notify_chat),
      new.circle_id, 'chat', join_names(array[new.user_id]), left(new.body, 180),
      jsonb_build_object('message_id', new.id));
  end if;
  return new;
end $$;
create trigger messages_push after insert on public.messages
for each row execute function public.on_message_insert();

create or replace function public.delete_account() returns void
language plpgsql security definer set search_path = public, auth as $$
declare c record;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  for c in select circle_id from circle_members where user_id = auth.uid() loop
    perform leave_circle(c.circle_id);
  end loop;
  delete from auth.users where id = auth.uid();
end $$;

-- -----------------------------------------------------------------------------
-- Row level security
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.push_tokens enable row level security;
alter table public.circles enable row level security;
alter table public.circle_members enable row level security;
alter table public.member_locations enable row level security;
alter table public.location_history enable row level security;
alter table public.places enable row level security;
alter table public.place_alert_prefs enable row level security;
alter table public.member_place_state enable row level security;
alter table public.place_events enable row level security;
alter table public.alert_suppressions enable row level security;
alter table public.motion_state enable row level security;
alter table public.trips enable row level security;
alter table public.messages enable row level security;
alter table public.lists enable row level security;
alter table public.list_items enable row level security;
alter table public.notifications enable row level security;
alter table public.join_attempts enable row level security;
alter table public.client_errors enable row level security;
create policy "apps report crashes" on public.client_errors for insert to anon, authenticated with check (true);

create policy "see circle profiles" on public.profiles for select using (shares_circle(id));
create policy "edit own profile" on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

create policy "own tokens" on public.push_tokens for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "members see circle" on public.circles for select using (is_circle_member(id));
create policy "admins rename circle" on public.circles for update using (is_circle_admin(id)) with check (is_circle_admin(id));

create policy "members see members" on public.circle_members for select using (is_circle_member(circle_id));

create policy "see circle locations" on public.member_locations for select using (shares_circle(user_id));
create policy "see circle history" on public.location_history for select using (shares_circle(user_id));
create policy "see circle trips" on public.trips for select using (shares_circle(user_id));
create policy "see own place state" on public.member_place_state for select using (shares_circle(user_id));

create policy "members read places" on public.places for select using (is_circle_member(circle_id));
create policy "members add places" on public.places for insert with check (is_circle_member(circle_id) and created_by = auth.uid());
create policy "members edit places" on public.places for update using (is_circle_member(circle_id)) with check (is_circle_member(circle_id));
create policy "members delete places" on public.places for delete using (is_circle_member(circle_id));

create policy "own alert prefs" on public.place_alert_prefs for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "members see place events" on public.place_events for select using (is_circle_member(circle_id));

create policy "members read chat" on public.messages for select using (is_circle_member(circle_id));
create policy "members post chat" on public.messages for insert
  with check (is_circle_member(circle_id) and user_id = auth.uid() and kind = 'text');

create policy "members lists" on public.lists for all using (is_circle_member(circle_id)) with check (is_circle_member(circle_id));
create policy "members list items" on public.list_items for all
  using (exists (select 1 from lists l where l.id = list_id and is_circle_member(l.circle_id)))
  with check (exists (select 1 from lists l where l.id = list_id and is_circle_member(l.circle_id)));

create policy "own notifications" on public.notifications for select using (user_id = auth.uid());
create policy "mark notifications read" on public.notifications for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "delete notifications" on public.notifications for delete using (user_id = auth.uid());

-- internal-only functions must not be callable from the app
revoke execute on function public.process_point(uuid, double precision, double precision, real, real, real, timestamptz) from public, anon, authenticated;
revoke execute on function public.finish_trip(uuid, double precision, double precision, timestamptz) from public, anon, authenticated;
revoke execute on function public.notify_users(uuid[], uuid, text, text, text, jsonb, boolean) from public, anon, authenticated;
revoke execute on function public.notify_low_battery(uuid, real) from public, anon, authenticated;
revoke execute on function public.notify_drive_start(uuid) from public, anon, authenticated;
revoke execute on function public.flush_place_events() from public, anon, authenticated;
revoke execute on function public.close_stale_trips() from public, anon, authenticated;
revoke execute on function public.prune_old_data() from public, anon, authenticated;
revoke execute on function public.travel_match(uuid, uuid, timestamptz, timestamptz, boolean) from public, anon, authenticated;
revoke execute on function public.travelled_together(uuid, uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Realtime + schedules
-- -----------------------------------------------------------------------------
alter publication supabase_realtime add table
  public.member_locations, public.messages, public.lists, public.list_items,
  public.places, public.circle_members, public.notifications, public.profiles, public.trips;

select cron.schedule('family-hub-flush-alerts', '30 seconds', 'select public.flush_place_events()');
select cron.schedule('family-hub-close-trips', '* * * * *', 'select public.close_stale_trips()');
select cron.schedule('family-hub-prune', '17 3 * * *', 'select public.prune_old_data()');
