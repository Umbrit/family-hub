-- Who is in which car right now, trains, and one "started driving" alert per car.

alter table public.member_locations
  add column if not exists vehicle text check (vehicle in ('car', 'train')),       -- null: not in one (or just got out)
  add column if not exists riding_with uuid[] not null default '{}';               -- as of this person's latest fix
-- activity / mode stay 'driving' / 'drive' for trains, so phones on an older version keep working
alter table public.trips
  add column if not exists rail boolean not null default false,                    -- the journey as a whole
  add column if not exists on_rail boolean not null default false,                 -- the latest answer
  add column if not exists rail_votes int not null default 0,
  add column if not exists rail_checked_at timestamptz;

update public.member_locations set vehicle = 'car' where activity = 'driving' and vehicle is null;

-- ---------------------------------------------------------------- who is riding with whom
-- For each recent fix of A: how far B was at that same moment. sure = B reported on both sides of it.
create or replace function public.ride_gaps(p_a uuid, p_b uuid, p_from timestamptz, p_to timestamptz)
returns table (at timestamptz, spd real, gap double precision, sure boolean, lim double precision)
language sql stable security definer set search_path = public as $$
  with pairs as (
    select a.lat, a.lng, coalesce(a.speed, 0) spd, a.recorded_at,
           p.lat plat, p.lng plng, p.recorded_at pt, coalesce(p.speed, 0) pspd,
           n.lat nlat, n.lng nlng, n.recorded_at nt
    from location_history a
    left join lateral (
      select b.* from location_history b
      where b.user_id = p_b and b.recorded_at <= a.recorded_at and b.recorded_at >= a.recorded_at - interval '60 seconds'
        and coalesce(b.accuracy, 0) <= 60
      order by b.recorded_at desc limit 1) p on true
    left join lateral (
      select b.* from location_history b
      where b.user_id = p_b and b.recorded_at >= a.recorded_at and b.recorded_at <= a.recorded_at + interval '60 seconds'
        and coalesce(b.accuracy, 0) <= 60
      order by b.recorded_at limit 1) n on true
    where a.user_id = p_a and a.recorded_at > p_from and a.recorded_at <= p_to and coalesce(a.accuracy, 0) <= 60
  )
  select recorded_at, spd::real,
    case
      when pt is not null and nt is not null then
        distance_m(lat, lng,
          plat + (nlat - plat) * coalesce(extract(epoch from recorded_at - pt) / nullif(extract(epoch from nt - pt), 0), 0),
          plng + (nlng - plng) * coalesce(extract(epoch from recorded_at - pt) / nullif(extract(epoch from nt - pt), 0), 0))
      -- B hasn't reported since: allow for how far B can have gone at the speed B was doing
      when pt is not null and recorded_at - pt <= interval '45 seconds' then
        greatest(0, distance_m(lat, lng, plat, plng) - least(pspd * extract(epoch from recorded_at - pt) * 1.3, 800))
    end,
    pt is not null and nt is not null,
    least(180, 70 + spd * 3.5)
  from pairs
$$;

-- Of two people, whoever reported last knows best whether they are still together.
create or replace function public.riding_together(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when a.updated_at >= b.updated_at then p_b = any(a.riding_with) else p_a = any(b.riding_with) end
       and a.vehicle is not null and b.vehicle is not null
       and a.activity = 'driving' and b.activity = 'driving'
    from member_locations a, member_locations b where a.user_id = p_a and b.user_id = p_b), false)
$$;

-- Runs after each upload and only ever writes the caller's own row, so two phones can't block each other.
create or replace function public.ride_update(p_user uuid, p_prev_at timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare
  me member_locations%rowtype;
  o member_locations%rowtype;
  t trips%rowtype;
  mps real;
  last_go timestamptz;
  in_it boolean;
  got_out boolean := false;
  was boolean;
  tog boolean;
  mine uuid[] := '{}';
  far int; seen int; far_span interval; worst double precision;
  ok int; total int; span interval; last_ok boolean;
begin
  select * into me from member_locations where user_id = p_user;
  if not found then return; end if;

  if me.activity is distinct from 'driving' then
    if me.vehicle is not null or me.riding_with <> '{}' then
      update member_locations set vehicle = null, riding_with = '{}' where user_id = p_user;
    end if;
    return;
  end if;

  mps := coalesce(me.speed, 0);
  -- traffic lights and jams keep you in the car; sitting still for long (sooner at a saved place) means parked
  select max(recorded_at) into last_go from location_history
  where user_id = p_user and recorded_at > me.updated_at - interval '6 minutes' and recorded_at <= me.updated_at and speed >= 2.5;
  in_it := case
    when mps >= 5 then true
    when last_go is null or me.updated_at - last_go > (case when me.place_id is not null then interval '45 seconds' else interval '3 minutes' end) then false
    else me.vehicle is not null end;

  for o in
    select distinct on (l.user_id) l.* from circle_members a
    join circle_members b on b.circle_id = a.circle_id and b.user_id <> a.user_id
    join member_locations l on l.user_id = b.user_id
    join profiles p on p.id = l.user_id and not p.sharing_paused
    where a.user_id = p_user and l.updated_at > me.updated_at - interval '5 minutes'
      and (l.activity = 'driving' or l.user_id = any(me.riding_with))
  loop
    was := case when p_prev_at is not null and p_prev_at >= o.updated_at then o.user_id = any(me.riding_with)
                else p_user = any(o.riding_with) end;
    tog := false;
    if was then
      -- still together unless the last fixes put real distance between us
      select count(*), count(*) filter (where gap > lim), max(at) filter (where gap > lim) - min(at) filter (where gap > lim), max(gap)
        into seen, far, far_span, worst
      from (select * from ride_gaps(p_user, o.user_id, me.updated_at - interval '90 seconds', me.updated_at)
            where gap is not null order by at desc limit 2) g;
      tog := not (far >= 2 and far_span >= interval '4 seconds') and not (seen > 0 and far = seen and worst > 500);
      if tog and o.activity is distinct from 'driving' then tog := false; end if;
    elsif in_it and mps >= 4 and o.vehicle is not null then
      -- joining takes most of a minute of moving side by side, so passing cars never count
      select count(*) filter (where gap <= lim), count(*),
             max(at) filter (where gap <= lim) - min(at) filter (where gap <= lim),
             (array_agg(gap <= lim order by at desc))[1]
        into ok, total, span, last_ok
      from ride_gaps(p_user, o.user_id, me.updated_at - interval '3 minutes', me.updated_at) where sure and spd >= 4;
      tog := ok >= 3 and ok >= 0.8 * total and span >= interval '40 seconds' and last_ok;
    end if;

    if tog then
      mine := mine || o.user_id;
    elsif (was or o.user_id = any(me.riding_with)) and mps < 2.5
          and (coalesce(o.speed, 0) >= 5 or mps > coalesce(o.speed, 0) + 0.5) then
      got_out := true; -- the car went on without me, or I walked away from it
    end if;
  end loop;

  if got_out then in_it := false; end if;
  if not in_it then mine := '{}'; end if;

  select tr.* into t from motion_state m join trips tr on tr.id = m.active_trip where m.user_id = p_user;
  update member_locations set
    vehicle = case when not in_it then null when t.on_rail then 'train' else 'car' end,
    riding_with = mine
  where user_id = p_user;
end $$;

-- hook into uploads: same function as before plus one guarded call at the end
do $do$
declare src text; before text;
begin
  select pg_get_functiondef(oid) into src from pg_proc
  where proname = 'report_locations' and pronamespace = 'public'::regnamespace;
  before := src;
  src := replace(src, '  first_pt jsonb;', E'  first_pt jsonb;\n  prev_at timestamptz;');
  src := replace(src, '  select battery into old_batt from member_locations where user_id = uid;',
                      '  select battery, updated_at into old_batt, prev_at from member_locations where user_id = uid;');
  src := replace(src, '  if n > 0 then perform eta_check_arrival(uid); end if;',
E'  if n > 0 then
    begin
      perform ride_update(uid, prev_at);
    exception when others then
      raise warning ''ride_update: %'', sqlerrm;
    end;
    perform eta_check_arrival(uid);
  end if;');
  if src = before or position('ride_update' in src) = 0 or position('prev_at from' in src) = 0 then
    raise exception 'report_locations has changed: update this migration';
  end if;
  execute src;
end $do$;

-- ---------------------------------------------------------------- "started driving": once per car, never to people in it
create table if not exists public.drive_notices (
  user_id uuid not null references public.profiles on delete cascade,
  circle_id uuid not null references public.circles on delete cascade,
  at timestamptz not null default now(),
  pending boolean not null default true,
  primary key (user_id, circle_id)
);
alter table public.drive_notices enable row level security;
revoke all on public.drive_notices from anon, authenticated;

create or replace function public.notify_drive_start(p_user uuid) returns void
language sql security definer set search_path = public as $$
  -- held for a moment by flush_drive_starts, to see who else is in the car and whether it's a train
  insert into drive_notices (user_id, circle_id) select p_user, circle_id from circle_members where user_id = p_user
  on conflict (user_id, circle_id) do update set at = now(), pending = true
    where not (drive_notices.at > now() - interval '3 minutes' and not drive_notices.pending)
$$;

create or replace function public.flush_drive_starts() returns int
language plpgsql security definer set search_path = public as $$
declare
  d drive_notices%rowtype;
  t trips%rowtype;
  grp uuid[];
  many boolean;
  train boolean;
  sent int := 0;
begin
  for d in select * from drive_notices where pending and at <= now() - interval '90 seconds' order by at loop
    if not (select pending from drive_notices where user_id = d.user_id and circle_id = d.circle_id) then continue; end if;
    select * into t from trips where user_id = d.user_id and mode = 'drive' and started_at > d.at - interval '30 minutes'
    order by started_at desc limit 1;
    if t.id is null then -- it turned out to be nothing
      update drive_notices set pending = false where user_id = d.user_id and circle_id = d.circle_id;
      continue;
    end if;
    -- the railway check is usually back by now; give it a little longer if not
    if t.status = 'active' and t.rail_checked_at is null and d.at > now() - interval '150 seconds' then continue; end if;

    grp := array_prepend(d.user_id, array(
      select cm.user_id from circle_members cm where cm.circle_id = d.circle_id and cm.user_id <> d.user_id
        and (riding_together(d.user_id, cm.user_id)
             or (travelled_together(d.user_id, cm.user_id, t.started_at, now())
                 and travelled_together(cm.user_id, d.user_id, t.started_at, now())))));
    many := cardinality(grp) > 1;
    train := t.on_rail or t.rail;

    -- everyone in the car is covered by this one alert
    insert into drive_notices (user_id, circle_id, pending) select u, d.circle_id, false from unnest(grp) u
    on conflict (user_id, circle_id) do update set at = now(), pending = false;

    perform notify_users(
      array(select cm.user_id from circle_members cm join profiles p on p.id = cm.user_id
            where cm.circle_id = d.circle_id and not (cm.user_id = any(grp)) and p.notify_drives),
      d.circle_id, 'drive', case when train then 'On a train' else 'Drive started' end,
      join_names(grp) || case when train and many then ' are on a train together' when train then ' is on a train'
                              when many then ' started driving together' else ' started driving' end,
      jsonb_build_object('user_id', d.user_id, 'users', to_jsonb(grp)));
    sent := sent + 1;
  end loop;
  return sent;
end $$;

-- ---------------------------------------------------------------- trains: do the fixes follow a railway line and not a road?
create table if not exists public.rail_checks (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips on delete cascade,
  points jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.rail_checks enable row level security;
revoke all on public.rail_checks from anon, authenticated;

-- asks the "rail" function about journeys at vehicle speed. Only a random id leaves the database this way.
create or replace function public.rail_sweep() returns int
language plpgsql security definer set search_path = public as $$
declare r record; pts jsonb; cid uuid; n int := 0;
begin
  delete from rail_checks where created_at < now() - interval '5 minutes';
  for r in
    select t.id, t.user_id, t.started_at from trips t join motion_state m on m.active_trip = t.id
    join member_locations l on l.user_id = t.user_id
    where t.mode = 'drive' and l.activity = 'driving' and l.vehicle is not null and l.updated_at > now() - interval '3 minutes'
      and (t.rail_checked_at is null or t.rail_checked_at < now() - (case when t.rail_votes = 0 then interval '55 seconds' else interval '3 minutes' end))
      and not exists (select 1 from rail_checks c where c.trip_id = t.id and c.created_at > now() - interval '55 seconds')
  loop
    select jsonb_agg(jsonb_build_array(lat, lng) order by recorded_at) into pts from (
      select lat, lng, recorded_at from location_history
      where user_id = r.user_id and recorded_at >= greatest(r.started_at, now() - interval '6 minutes')
        and speed >= 5 and coalesce(accuracy, 0) <= 30
      order by recorded_at desc limit 40) x;
    if coalesce(jsonb_array_length(pts), 0) < 5 then continue; end if;
    insert into rail_checks (trip_id, points) values (r.id, pts) returning id into cid;
    perform net.http_post(url := 'https://kqwqbbtulmxiznullifs.supabase.co/functions/v1/rail',
                          body := jsonb_build_object('id', cid), headers := '{"Content-Type": "application/json"}'::jsonb);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.rail_take(p_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$ select points from rail_checks where id = p_id $$;

create or replace function public.rail_verdict(p_id uuid, p_verdict text) returns void
language plpgsql security definer set search_path = public as $$
declare tid uuid; t trips%rowtype;
begin
  delete from rail_checks where id = p_id returning trip_id into tid;
  if tid is null then return; end if;
  update trips set rail_checked_at = now(),
    on_rail = case p_verdict when 'train' then true when 'road' then false else on_rail end,
    rail_votes = rail_votes + case p_verdict when 'train' then 1 when 'road' then -1 else 0 end,
    rail = rail_votes + case p_verdict when 'train' then 1 when 'road' then -1 else 0 end > 0
  where id = tid returning * into t;
  update member_locations set vehicle = case when t.on_rail then 'train' else 'car' end
  where user_id = t.user_id and vehicle is not null and activity = 'driving' and t.status = 'active'
    and vehicle is distinct from case when t.on_rail then 'train' else 'car' end;
end $$;

revoke execute on function public.ride_gaps(uuid, uuid, timestamptz, timestamptz), public.riding_together(uuid, uuid),
  public.ride_update(uuid, timestamptz), public.notify_drive_start(uuid), public.flush_drive_starts(), public.rail_sweep(),
  public.rail_take(uuid), public.rail_verdict(uuid, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.rail_take(uuid), public.rail_verdict(uuid, text) to service_role;
  end if;
end $$;

select cron.schedule('family-hub-drives', '30 seconds', 'select public.rail_sweep(); select public.flush_drive_starts();');
