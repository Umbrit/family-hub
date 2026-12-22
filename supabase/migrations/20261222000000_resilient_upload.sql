-- =============================================================================
-- Family Hub — location uploads that can't be blocked
--   * one malformed or failing point no longer rejects the whole batch
--   * the reply says how many points were accepted / skipped and the server time
-- =============================================================================

create or replace function public.report_locations(p_points jsonb, p_battery real default null,
                                                   p_charging boolean default null, p_device text default null,
                                                   p_offline_since timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  pt jsonb;
  old_batt real;
  n int := 0;
  skipped int := 0;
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
    -- a phone the account has never heard of is simply "not the active one" (never "removed", which signs a
    -- phone out: that must only come from the phone's own explicit check, not from a location upload)
    return jsonb_build_object('accepted', 0, 'paused', false, 'device', 'standby');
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

  -- Only well-formed points are considered, and one bad point can never reject the whole batch
  -- (a single poisoned point used to block every later upload from that phone for good).
  for pt in
    select value from jsonb_array_elements(coalesce(p_points, '[]'::jsonb))
    where jsonb_typeof(value) = 'object'
      and jsonb_typeof(value->'lat') = 'number' and jsonb_typeof(value->'lng') = 'number' and jsonb_typeof(value->'t') = 'number'
    order by (value->>'t')::double precision
    limit 500
  loop
    begin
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
    exception when others then
      skipped := skipped + 1;
      raise warning 'report_locations: skipped a point: %', sqlerrm;
    end;
  end loop;

  if p_battery is not null and p_battery >= 0 then
    update member_locations set battery = p_battery, is_charging = p_charging where user_id = uid;
    if p_battery <= fh_setting('low_battery') and coalesce(old_batt, 1) > fh_setting('low_battery')
       and not coalesce(p_charging, false) then
      perform notify_low_battery(uid, p_battery);
    end if;
  end if;

  if n > 0 then perform eta_check_arrival(uid); end if;

  return jsonb_build_object('accepted', n, 'skipped', skipped, 'paused', false, 'device', 'active', 'at', now());
end $$;


-- =============================================================================
-- A phone set up again (reinstall) takes over from an account phone that's been unused for 3 days
-- =============================================================================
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

  -- the account's active phone hasn't been used for 3 days (e.g. the app was uninstalled and set up again):
  -- this phone simply takes over, no question asked
  if not known and act is not null and act <> p_device
     and coalesce((select last_seen from user_devices where user_id = uid and device_id = act), '-infinity') < now() - interval '3 days' then
    perform use_this_device(p_device, true);
    act := p_device;
  end if;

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

