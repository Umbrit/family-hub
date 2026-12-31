-- Profile photos and shared family events.

-- ---------------------------------------------------------------- photos
-- A small square JPEG (about 15 KB) kept in its own table so loading profiles stays light.
-- profiles.photo_at tells phones when to fetch it again; null = no photo.
alter table public.profiles add column if not exists photo_at timestamptz;

create table if not exists public.profile_photos (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  data text not null check (length(data) between 100 and 150000 and data like '/9j/%'),
  updated_at timestamptz not null default now()
);
alter table public.profile_photos enable row level security;
create policy "family sees photos" on public.profile_photos for select using (shares_circle(user_id));

/** base64 JPEG, or null to remove it */
create or replace function public.set_profile_photo(p_data text) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare at timestamptz := now();
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if p_data is null then
    delete from profile_photos where user_id = auth.uid();
    at := null;
  else
    insert into profile_photos (user_id, data, updated_at) values (auth.uid(), p_data, at)
    on conflict (user_id) do update set data = excluded.data, updated_at = excluded.updated_at;
  end if;
  update profiles set photo_at = at where id = auth.uid();
  return at;
end $$;
revoke execute on function public.set_profile_photo(text) from public, anon;
grant execute on function public.set_profile_photo(text) to authenticated;

-- ---------------------------------------------------------------- events
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.circles (id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 80),
  emoji text not null default '📅' check (length(emoji) <= 16),
  starts_at timestamptz not null,
  ends_at timestamptz check (ends_at is null or ends_at > starts_at),
  all_day boolean not null default false,
  tz text not null default 'Europe/London' check (length(tz) <= 64),
  place_id uuid references public.places (id) on delete set null,
  place_name text check (length(place_name) <= 200),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  notes text check (length(notes) <= 1000),
  repeats text not null default 'never' check (repeats in ('never', 'weekly', 'monthly', 'yearly')),
  /** when the repeating series began: monthly on the 31st stays on the 31st where there is one */
  series_start timestamptz not null default now(),
  /** minutes before the start (before 9am for all-day events); null = no reminder */
  remind_min int check (remind_min between 0 and 20160),
  reminded_for timestamptz,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists events_circle_time on public.events (circle_id, starts_at);

create table if not exists public.event_replies (
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  status text not null check (status in ('yes', 'maybe', 'no')),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);

alter table public.events enable row level security;
alter table public.event_replies enable row level security;
create policy "family sees events" on public.events for select using (is_circle_member(circle_id));
create policy "family adds events" on public.events for insert with check (is_circle_member(circle_id) and created_by = auth.uid());
create policy "creator or admin edits events" on public.events for update
  using (is_circle_member(circle_id) and (created_by = auth.uid() or is_circle_admin(circle_id)))
  with check (is_circle_member(circle_id));
create policy "creator or admin deletes events" on public.events for delete
  using (is_circle_member(circle_id) and (created_by = auth.uid() or is_circle_admin(circle_id)));
create policy "family sees replies" on public.event_replies for select
  using (exists (select 1 from events e where e.id = event_id and is_circle_member(e.circle_id)));
create policy "own reply" on public.event_replies for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (select 1 from events e where e.id = event_id and is_circle_member(e.circle_id)));

-- the server looks after these columns; an event can't be moved to another circle
revoke insert, update on public.events from anon, authenticated;
grant insert (circle_id, title, emoji, starts_at, ends_at, all_day, tz, place_id, place_name, lat, lng, notes, repeats, remind_min, created_by) on public.events to authenticated;
grant update (title, emoji, starts_at, ends_at, all_day, tz, place_id, place_name, lat, lng, notes, repeats, remind_min) on public.events to authenticated;

/** "Fri 2 Jan at 18:00" in the event's own time zone */
create or replace function public.event_when(e public.events) returns text
language sql stable set search_path = public as $$
  select to_char(e.starts_at at time zone e.tz, 'FMDy FMDD FMMon') ||
         case when e.all_day then '' else ' at ' || to_char(e.starts_at at time zone e.tz, 'HH24:MI') end
$$;

/** tell everyone in the circle except whoever did it, using each person's own names for people */
create or replace function public.notify_event(e public.events, p_by uuid, p_title text, p_verb text) returns void
language plpgsql security definer set search_path = public as $$
declare m record;
begin
  for m in select user_id from circle_members where circle_id = e.circle_id and user_id is distinct from p_by loop
    perform notify_users(array[m.user_id], e.circle_id, 'event', p_title,
      name_for(m.user_id, p_by) || ' ' || p_verb || ' ' || e.emoji || ' ' || e.title || ', ' || event_when(e),
      -- "event:<id>" lets the phone's own alert (which opens /member/<user_id>) land on the event
      jsonb_build_object('event_id', e.id, 'user_id', 'event:' || e.id));
  end loop;
end $$;

create or replace function public.event_before() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not valid_tz(new.tz) then new.tz := 'Europe/London'; end if;
  if new.place_id is not null and not exists (select 1 from places where id = new.place_id and circle_id = new.circle_id) then
    raise exception 'place is not in this circle';
  end if;
  -- a person set the time (the repeat job has no signed-in user)
  if tg_op = 'INSERT' or (auth.uid() is not null and new.starts_at is distinct from old.starts_at) then
    new.series_start := new.starts_at;
  end if;
  return new;
end $$;
create trigger event_before before insert or update on public.events for each row execute function public.event_before();

create or replace function public.event_after() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return null; end if;
  if tg_op = 'INSERT' then
    insert into event_replies (event_id, user_id, status) values (new.id, auth.uid(), 'yes') on conflict do nothing;
    if new.starts_at > now() - interval '1 day' then perform notify_event(new, auth.uid(), 'New event', 'added'); end if;
  elsif tg_op = 'UPDATE' then
    if (new.starts_at, new.all_day, new.place_name) is distinct from (old.starts_at, old.all_day, old.place_name)
       and new.starts_at > now() - interval '1 day' then
      perform notify_event(new, auth.uid(), 'Event changed', 'changed');
    end if;
  elsif old.starts_at > now() and exists (select 1 from circles where id = old.circle_id) then
    perform notify_event(old, auth.uid(), 'Event cancelled', 'cancelled');
  end if;
  return null;
end $$;
create trigger event_after after insert or update or delete on public.events for each row execute function public.event_after();

/** when to remind: before the start, or before 9am on the day for all-day events */
create or replace function public.event_remind_at(e public.events) returns timestamptz
language sql stable set search_path = public as $$
  select case when e.all_day then (date_trunc('day', e.starts_at at time zone e.tz) + interval '9 hours') at time zone e.tz else e.starts_at end
         - make_interval(mins => e.remind_min)
$$;

/** every minute: send reminders, then move finished repeating events on to their next date */
create or replace function public.run_events(p_now timestamptz default now()) returns int
language plpgsql security definer set search_path = public as $$
declare
  e events;
  due timestamptz;
  who uuid[];
  n int := 0;
  k int;
  first timestamp;
  nxt timestamptz;
begin
  for e in select * from events where remind_min is not null and reminded_for is distinct from starts_at
           and starts_at < p_now + interval '15 days' and starts_at > p_now - interval '1 day' loop
    due := event_remind_at(e);
    continue when due > p_now;
    update events set reminded_for = starts_at where id = e.id;
    -- added after its reminder time, or the server was down for a while: say nothing rather than something stale
    continue when e.created_at > due or p_now > due + interval '20 minutes';
    select array_agg(m.user_id) into who from circle_members m
      where m.circle_id = e.circle_id and not exists (select 1 from event_replies r where r.event_id = e.id and r.user_id = m.user_id and r.status = 'no');
    perform notify_users(who, e.circle_id, 'event', e.emoji || ' ' || e.title,
      event_when(e) || coalesce(' · ' || nullif(e.place_name, ''), ''), jsonb_build_object('event_id', e.id, 'user_id', 'event:' || e.id));
    n := n + 1;
  end loop;

  for e in select * from events where repeats <> 'never'
           and coalesce(ends_at, starts_at + case when all_day then interval '1 day' else interval '3 hours' end) < p_now loop
    first := e.series_start at time zone e.tz;
    k := case e.repeats
      when 'weekly' then floor(extract(epoch from p_now - e.series_start) / 604800)
      when 'monthly' then (extract(year from age(p_now, e.series_start)) * 12 + extract(month from age(p_now, e.series_start)))
      else extract(year from age(p_now, e.series_start)) end;
    k := greatest(k - 1, 0);
    loop
      nxt := (first + case e.repeats when 'weekly' then make_interval(weeks => k) when 'monthly' then make_interval(months => k) else make_interval(years => k) end) at time zone e.tz;
      exit when nxt > e.starts_at and nxt + coalesce(e.ends_at - e.starts_at, case when e.all_day then interval '1 day' else interval '3 hours' end) > p_now;
      k := k + 1;
    end loop;
    update events set starts_at = nxt, ends_at = nxt + (e.ends_at - e.starts_at) where id = e.id;
    delete from event_replies where event_id = e.id; -- a new date, so everyone answers again
  end loop;
  return n;
end $$;
revoke execute on function public.run_events(timestamptz), public.notify_event(public.events, uuid, text, text), public.event_when(public.events),
  public.event_remind_at(public.events), public.event_before(), public.event_after() from public, anon, authenticated;

alter publication supabase_realtime add table public.events, public.event_replies;
select cron.schedule('family-hub-events', '* * * * *', 'select public.run_events()');
