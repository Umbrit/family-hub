-- =============================================================================
-- Family Hub — native background sync, ring a phone, no-show and inactivity alerts
--   * each phone gets its own long-lived key, so sharing never depends on a
--     sign-in session that can expire while the app is closed
--   * ring_phone: make someone's phone ring loudly even on silent (3 per day)
--   * no-show alerts: someone hasn't arrived at a place by a set time
--   * inactivity alerts: a phone hasn't moved or been used for some hours
-- =============================================================================

-- ---------------------------------------------------------------- phone keys
create table if not exists public.device_keys (
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id text not null check (char_length(device_id) between 8 and 64),
  key_hash bytea not null unique,
  created_at timestamptz not null default now(),
  primary key (user_id, device_id)
);
alter table public.device_keys enable row level security; -- no policies: only the functions below use it

-- when someone last moved or used their phone. Never readable by the family; only drives inactivity alerts.
create table if not exists public.member_activity (
  user_id uuid primary key references auth.users (id) on delete cascade,
  active_at timestamptz not null
);
alter table public.member_activity enable row level security;

-- short trail from the background service (why it stopped, what restarted it)
create table if not exists public.device_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  device_id text,
  at timestamptz not null default now(),
  line text not null
);
create index if not exists device_log_user_idx on public.device_log (user_id, at desc);
alter table public.device_log enable row level security;

create or replace function public.key_digest(p_key text) returns bytea
language sql immutable set search_path = public, extensions as $$ select digest(p_key, 'sha256') $$;

/* a fresh key for this phone (replaces its previous one) */
create or replace function public.device_key(p_device text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  uid uuid := auth.uid();
  k text := encode(gen_random_bytes(32), 'hex');
begin
  if uid is null then raise exception 'not authenticated'; end if;
  insert into device_keys (user_id, device_id, key_hash) values (uid, p_device, key_digest(k))
  on conflict (user_id, device_id) do update set key_hash = excluded.key_hash, created_at = now();
  return k;
end $$;

create or replace function public.forget_device_key(p_device text) returns void
language sql security definer set search_path = public as $$
  delete from device_keys where user_id = auth.uid() and device_id = p_device
$$;

-- ---------------------------------------------------------------- ring a phone
create table if not exists public.phone_rings (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'ringing', 'stopped', 'missed')),
  created_at timestamptz not null default now(),
  ringing_at timestamptz,
  ended_at timestamptz
);
create index if not exists phone_rings_from_idx on public.phone_rings (from_user, created_at desc);
create index if not exists phone_rings_to_idx on public.phone_rings (to_user, created_at desc);
alter table public.phone_rings enable row level security;
drop policy if exists "own rings" on public.phone_rings;
create policy "own rings" on public.phone_rings for select to authenticated using (from_user = auth.uid() or to_user = auth.uid());
revoke insert, update, delete on public.phone_rings from anon, authenticated;

/* how many rings you have left in the last 24 hours */
create or replace function public.rings_left() returns int
language sql stable security definer set search_path = public as $$
  select greatest(0, 3 - count(*))::int from phone_rings
  where from_user = auth.uid() and created_at > now() - interval '24 hours' and status <> 'missed'
$$;

create or replace function public.ring_phone(p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  r phone_rings%rowtype;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if p_user = uid or not shares_circle(p_user) then raise exception 'not allowed'; end if;
  -- one at a time per person, so two quick taps can't slip past the limit
  perform pg_advisory_xact_lock(hashtext('ring' || uid::text));
  update phone_rings set status = 'missed', ended_at = now()
  where to_user = p_user and status = 'waiting' and created_at < now() - interval '10 minutes';
  -- already trying: carry on with that one instead of using up another
  select * into r from phone_rings where from_user = uid and to_user = p_user and status in ('waiting', 'ringing')
    and created_at > now() - interval '10 minutes' order by created_at desc limit 1;
  if not found then
    if rings_left() <= 0 then raise exception 'You can ring phones 3 times a day. Try again tomorrow.'; end if;
    insert into phone_rings (from_user, to_user) values (uid, p_user) returning * into r;
  end if;
  return jsonb_build_object('id', r.id, 'status', r.status, 'left', rings_left());
end $$;

create or replace function public.stop_ring(p_ring uuid) returns void
language sql security definer set search_path = public as $$
  update phone_rings set status = 'stopped', ended_at = now()
  where id = p_ring and (from_user = auth.uid() or to_user = auth.uid()) and status in ('waiting', 'ringing')
$$;

-- ---------------------------------------------------------------- what the phone's background service calls
/* Everything in one request: upload points, get alerts to show, and find out if the phone should ring.
   Signed with the phone's own key instead of a sign-in session. */
create or replace function public.device_sync(p_key text, p_points jsonb default '[]', p_battery real default null,
                                              p_charging boolean default null, p_offline_since timestamptz default null,
                                              p_active timestamptz default null, p_seen timestamptz default null,
                                              p_log jsonb default '[]')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  dk device_keys%rowtype;
  res jsonb;
  ml member_locations%rowtype;
  notes jsonb;
  ring jsonb;
  act timestamptz;
begin
  select * into dk from device_keys where key_hash = key_digest(coalesce(p_key, ''));
  if not found then return jsonb_build_object('device', 'unknown'); end if;
  -- act as this phone's owner for the rest of this request only
  perform set_config('request.jwt.claim.sub', dk.user_id::text, true);

  insert into device_log (user_id, device_id, at, line)
  select dk.user_id, dk.device_id, least(now(), to_timestamp((l->>'t')::double precision / 1000)), left(l->>'m', 300)
  from (select value l from jsonb_array_elements(coalesce(p_log, '[]'::jsonb)) limit 50) s
  where jsonb_typeof(l->'t') = 'number' and l->>'m' is not null;

  res := report_locations(coalesce(p_points, '[]'::jsonb), p_battery, p_charging, dk.device_id, p_offline_since);
  if res->>'device' is distinct from 'active' then return res; end if;
  update user_devices set last_seen = now() where user_id = dk.user_id and device_id = dk.device_id;

  select * into ml from member_locations where user_id = dk.user_id;
  act := least(p_active, now());
  if ml.speed >= fh_setting('journey_speed') or ml.activity <> 'still' then act := greatest(act, least(ml.updated_at, now())); end if;
  if act is not null then
    insert into member_activity values (dk.user_id, act)
    on conflict (user_id) do update set active_at = greatest(member_activity.active_at, excluded.active_at);
  end if;

  if p_seen is not null then
    select jsonb_agg(jsonb_build_object('id', n.id, 'kind', n.kind, 'title', n.title, 'body', n.body, 'data', n.data, 'at', n.created_at)
                     order by n.created_at) into notes
    from (select * from notifications where user_id = dk.user_id and created_at > greatest(p_seen, now() - interval '30 minutes')
          order by created_at limit 20) n;
  end if;

  select jsonb_build_object('id', r.id, 'by', join_names(array[r.from_user])) into ring
  from phone_rings r where r.to_user = dk.user_id and r.status = 'waiting' and r.created_at > now() - interval '10 minutes'
  order by r.created_at limit 1;

  return res || jsonb_build_object('watched', circle_watched(), 'notes', coalesce(notes, '[]'::jsonb), 'ring', ring, 'now', now());
end $$;

/* the phone says it is ringing / was stopped; the answer tells it whether to keep going */
create or replace function public.device_ring(p_key text, p_ring uuid, p_status text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid; s text;
begin
  select user_id into uid from device_keys where key_hash = key_digest(coalesce(p_key, ''));
  if uid is null then return 'unknown'; end if;
  if p_status = 'ringing' then
    update phone_rings set status = 'ringing', ringing_at = coalesce(ringing_at, now()) where id = p_ring and to_user = uid and status = 'waiting';
  elsif p_status = 'stopped' then
    update phone_rings set status = 'stopped', ended_at = now() where id = p_ring and to_user = uid and status in ('waiting', 'ringing');
  end if;
  select status into s from phone_rings where id = p_ring and to_user = uid;
  return coalesce(s, 'stopped');
end $$;

-- ---------------------------------------------------------------- no-show and inactivity alerts
create or replace function public.valid_tz(p text) returns boolean
language sql stable as $$ select exists (select 1 from pg_timezone_names where name = p) $$;

create table if not exists public.no_show_alerts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id uuid not null references auth.users (id) on delete cascade,
  place_id uuid not null references public.places (id) on delete cascade,
  at_time time not null,
  tz text not null default 'Europe/London',
  -- ISO weekdays 1 = Monday … 7 = Sunday. Empty = once, on on_date.
  days int[] not null default '{}' check (days <@ array[1, 2, 3, 4, 5, 6, 7]),
  on_date date,
  grace_min int not null default 10 check (grace_min between 0 and 120),
  enabled boolean not null default true,
  checked_on date,
  created_at timestamptz not null default now(),
  check (cardinality(days) > 0 or on_date is not null)
);
create table if not exists public.inactivity_alerts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id uuid not null references auth.users (id) on delete cascade,
  hours int not null default 6 check (hours between 1 and 24),
  -- only between these times, so a normal night's sleep never counts
  from_time time not null default '08:00',
  to_time time not null default '22:00',
  tz text not null default 'Europe/London',
  enabled boolean not null default true,
  told_at timestamptz,
  created_at timestamptz not null default now(),
  check (from_time < to_time),
  unique (owner_id, subject_id)
);
alter table public.no_show_alerts enable row level security;
alter table public.inactivity_alerts enable row level security;
drop policy if exists "own no-show alerts" on public.no_show_alerts;
create policy "own no-show alerts" on public.no_show_alerts for all to authenticated using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and subject_id <> auth.uid() and shares_circle(subject_id) and valid_tz(tz)
    and exists (select 1 from places p join circle_members a on a.circle_id = p.circle_id and a.user_id = auth.uid()
                join circle_members b on b.circle_id = p.circle_id and b.user_id = subject_id where p.id = place_id));
drop policy if exists "own inactivity alerts" on public.inactivity_alerts;
create policy "own inactivity alerts" on public.inactivity_alerts for all to authenticated using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and subject_id <> auth.uid() and shares_circle(subject_id) and valid_tz(tz));

/* the name this person sees (their own nickname for them first) */
create or replace function public.name_for(p_viewer uuid, p_subject uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nickname from member_nicknames where owner_id = p_viewer and subject_id = p_subject),
                  (select display_name from profiles where id = p_subject), 'Someone')
$$;
create or replace function public.still_family(p_a uuid, p_b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from circle_members a join circle_members b on a.circle_id = b.circle_id where a.user_id = p_a and b.user_id = p_b)
$$;

create or replace function public.check_no_shows(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare
  a record;
  d date;
  expected timestamptz;
  due timestamptz;
  seen timestamptz;
  n int := 0;
  who text;
begin
  for a in select x.*, p.name as place_name, p.circle_id from no_show_alerts x join places p on p.id = x.place_id where x.enabled loop
    -- yesterday too: 23:55 plus the extra minutes falls after midnight
    foreach d in array array[(p_now at time zone a.tz)::date - 1, (p_now at time zone a.tz)::date] loop
      continue when a.checked_on is not null and a.checked_on >= d;
      continue when case when cardinality(a.days) > 0 then not (extract(isodow from d)::int = any(a.days)) else a.on_date is distinct from d end;
      expected := (d + a.at_time) at time zone a.tz;
      due := expected + make_interval(mins => a.grace_min);
      continue when p_now < due;
      update no_show_alerts set checked_on = d, enabled = cardinality(days) > 0 where id = a.id;
      -- set up after the time had passed, or the server was down for a while: say nothing rather than something stale
      continue when a.created_at > expected or p_now > due + interval '20 minutes';
      continue when not still_family(a.owner_id, a.subject_id);
      -- there now, or was there around that time
      continue when exists (select 1 from member_place_state where user_id = a.subject_id and place_id = a.place_id and inside);
      continue when exists (select 1 from place_events where user_id = a.subject_id and place_id = a.place_id
                            and occurred_at between expected - interval '2 hours' and p_now);
      select updated_at into seen from member_locations where user_id = a.subject_id;
      who := name_for(a.owner_id, a.subject_id);
      perform notify_users(array[a.owner_id], a.circle_id, 'no_show', 'No-show alert',
        case when seen is null or seen < p_now - interval '20 minutes'
          then who || ' may not have arrived at ' || a.place_name || '. Their phone hasn''t updated since ' ||
               coalesce(to_char(seen at time zone a.tz, case when (seen at time zone a.tz)::date = (p_now at time zone a.tz)::date then 'HH24:MI' else 'DD Mon HH24:MI' end), 'they joined')
          else who || ' hasn''t arrived at ' || a.place_name || '. Expected by ' || to_char(a.at_time, 'HH24:MI') end,
        jsonb_build_object('user_id', a.subject_id, 'place_id', a.place_id));
      n := n + 1;
    end loop;
  end loop;
  return n;
end $$;

create or replace function public.check_inactivity(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare
  a record;
  local_now timestamp;
  day_start timestamptz;
  base timestamptz;
  n int := 0;
  who text;
begin
  for a in
    select x.*, m.active_at, p.sharing_paused from inactivity_alerts x
    join member_activity m on m.user_id = x.subject_id join profiles p on p.id = x.subject_id
    where x.enabled
  loop
    local_now := p_now at time zone a.tz;
    continue when a.sharing_paused or local_now::time not between a.from_time and a.to_time;
    -- the clock starts when the day does, so sleeping in isn't "inactive for 10 hours"
    day_start := (local_now::date + a.from_time) at time zone a.tz;
    base := greatest(a.active_at, day_start, a.created_at);
    continue when p_now < base + make_interval(hours => a.hours);
    -- once per quiet spell
    continue when a.told_at is not null and a.told_at >= greatest(a.active_at, day_start);
    continue when not still_family(a.owner_id, a.subject_id);
    update inactivity_alerts set told_at = p_now where id = a.id;
    who := name_for(a.owner_id, a.subject_id);
    perform notify_users(array[a.owner_id],
      (select x.circle_id from circle_members x join circle_members y on x.circle_id = y.circle_id where x.user_id = a.owner_id and y.user_id = a.subject_id limit 1),
      'inactive', 'Inactivity alert',
      who || ' hasn''t moved or used their phone since ' ||
        to_char(a.active_at at time zone a.tz, case when (a.active_at at time zone a.tz)::date = local_now::date then 'HH24:MI' else 'DD Mon HH24:MI' end),
      jsonb_build_object('user_id', a.subject_id));
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.prune_native() returns void
language sql security definer set search_path = public as $$
  delete from device_log where at < now() - interval '7 days';
  delete from phone_rings where created_at < now() - interval '7 days';
  update phone_rings set status = 'missed', ended_at = now() where status = 'waiting' and created_at < now() - interval '10 minutes';
  update phone_rings set status = 'stopped', ended_at = now() where status = 'ringing' and ringing_at < now() - interval '5 minutes';
$$;

-- ---------------------------------------------------------------- who may call what
revoke execute on function public.key_digest(text), public.name_for(uuid, uuid), public.still_family(uuid, uuid), public.check_no_shows(timestamptz),
  public.check_inactivity(timestamptz), public.prune_native() from public, anon, authenticated;
revoke execute on function public.device_key(text), public.forget_device_key(text), public.ring_phone(uuid), public.rings_left(), public.stop_ring(uuid) from public, anon;
grant execute on function public.device_key(text), public.forget_device_key(text), public.ring_phone(uuid), public.rings_left(), public.stop_ring(uuid) to authenticated;
grant execute on function public.device_sync(text, jsonb, real, boolean, timestamptz, timestamptz, timestamptz, jsonb), public.device_ring(text, uuid, text) to anon, authenticated;

select cron.schedule('family-hub-no-show', '* * * * *', 'select public.check_no_shows()');
select cron.schedule('family-hub-inactivity', '*/5 * * * *', 'select public.check_inactivity()');
select cron.schedule('family-hub-prune-native', '* * * * *', 'select public.prune_native()');
