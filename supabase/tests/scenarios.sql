-- Family Hub backend scenario tests. Run with: ./supabase/tests/run.sh
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- ---------------------------------------------------------------- helpers
create function t_user(p_name text) returns uuid language sql as $$
  insert into auth.users (email, raw_user_meta_data)
  values (lower(p_name) || '@example.com', jsonb_build_object('display_name', p_name)) returning id
$$;
create function t_as(p uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', p::text, false)
$$;
create function t_id(p_name text) returns uuid language sql security definer as $$
  select id from profiles where display_name = p_name
$$;
-- report one batch for a user. points: (lat, lng, speed, seconds_ago)
create function t_report(p_user text, p_pts double precision[][], p_batt real default null)
returns void language plpgsql as $$
declare arr jsonb := '[]'; i int;
begin
  for i in 1..array_length(p_pts, 1) loop
    arr := arr || jsonb_build_object('lat', p_pts[i][1], 'lng', p_pts[i][2], 'accuracy', 10,
                                     'speed', p_pts[i][3],
                                     't', extract(epoch from now() - make_interval(secs => p_pts[i][4])) * 1000);
  end loop;
  perform t_as(t_id(p_user));
  perform report_locations(arr, p_batt, false);
end $$;
-- straight-line drive: n points, step_sec apart, finishing end_ago seconds ago
create function t_drive(p_user text, lat1 double precision, lng1 double precision,
                        lat2 double precision, lng2 double precision,
                        p_start_ago double precision, p_n int, p_step double precision,
                        p_from int default 1, p_to int default null)
returns void language plpgsql as $$
declare pts double precision[][] := '{}'; i int; f double precision; spd double precision;
begin
  spd := distance_m(lat1, lng1, lat2, lng2) / ((p_n - 1) * p_step);
  for i in p_from..coalesce(p_to, p_n) loop
    f := (i - 1)::float / (p_n - 1);
    pts := pts || array[[lat1 + (lat2 - lat1) * f, lng1 + (lng2 - lng1) * f,
                         case when i = p_n then 0 else spd end, p_start_ago - (i - 1) * p_step]];
  end loop;
  perform t_report(p_user, pts);
end $$;
-- pretend the settle delay has passed, then run the cron job
create function t_flush() returns int language plpgsql as $$
begin
  update place_events set created_at = created_at - interval '5 minutes' where status = 'pending';
  return flush_place_events();
end $$;
create function t_flush_drives() returns int language plpgsql as $$
begin
  update drive_notices set at = at - interval '5 minutes' where pending;
  return flush_drive_starts();
end $$;
create function t_notes(p_user text, p_kind text default 'place') returns text[] language sql as $$
  select coalesce(array_agg(body order by created_at, body), '{}') from notifications
  where user_id = t_id(p_user) and kind = p_kind
$$;
create function t_eq(p_label text, got anyelement, want anyelement) returns void language plpgsql as $$
begin
  if got is distinct from want then
    raise exception 'FAIL %: got % want %', p_label, got, want;
  end if;
  raise notice 'ok  %', p_label;
end $$;
create function t_clear() returns void language sql as $$ delete from notifications; delete from net.sent; delete from drive_notices; $$;

set client_min_messages = notice;

-- ---------------------------------------------------------------- setup
-- Home (40.000,-75.000)  School 3.3 km north  Shop 2.5 km east  Park 2 km west
do $$
declare mom uuid := t_user('Mom'); c circles%rowtype;
begin
  perform t_user('Dad'); perform t_user('Ava'); perform t_user('Ben'); perform t_user('Stranger');
  perform t_as(mom);
  c := create_circle('The Smiths');
  perform t_eq('invite code is 6 digits', c.invite_code ~ '^[0-9]{6}$', true);
  perform t_as(t_id('Dad')); perform join_circle(substr(c.invite_code,1,3) || ' ' || substr(c.invite_code,4));
  perform t_as(t_id('Ava')); perform join_circle(c.invite_code);
  perform t_as(t_id('Ben')); perform join_circle(c.invite_code);
  perform t_as(t_id('Stranger')); perform create_circle('Other family');
  perform t_as(mom);
  insert into places (circle_id, name, lat, lng, radius, created_by) values
    (c.id, 'Home',   40.000, -75.000, 150, mom),
    (c.id, 'School', 40.030, -75.000, 150, mom),
    (c.id, 'Shop',   40.000, -74.970, 150, mom),
    (c.id, 'Park',   40.000, -75.0235, 150, mom);
  perform t_eq('circle has 4 members', (select count(*)::int from circle_members where circle_id = c.id), 4);
end $$;

-- First fixes initialise silently (no "arrived" spam on install)
select t_report('Dad', array[[40.0001, -75.0001, 0, 7200]]);
select t_report('Mom', array[[40.0300, -75.0000, 0, 7200]]);
select t_report('Ava', array[[40.0301, -75.0001, 0, 7200]]);
select t_report('Ben', array[[40.1000, -75.1000, 0, 7200]], 0.5);
select t_eq('first fixes create no events', (select count(*)::int from place_events), 0);

-- ---------------------------------------------------------------- 1. together in a car
-- Mom & Ava drive School -> Home in the same car. Dad is at home, Ben elsewhere.
select t_drive('Mom', 40.0300, -75.0000, 40.0000, -75.0000, 6000, 12, 20);
select t_drive('Ava', 40.0302, -75.0001, 40.0002, -75.0001, 5995, 12, 20);
select t_eq('4 raw events (2 leave, 2 arrive)', (select count(*)::int from place_events), 4);
select t_eq('flush sends exactly 2 grouped alerts', t_flush(), 2);
select t_eq('Dad: one combined leave + one combined arrive', t_notes('Dad'),
  array['Ava & Mom left School together', 'Ava & Mom arrived at Home together']);
select t_eq('Ben gets the same two alerts', cardinality(t_notes('Ben')), 2);
select t_eq('Mom is never told about Ava', cardinality(t_notes('Mom')), 0);
select t_eq('Ava is never told about Mom', cardinality(t_notes('Ava')), 0);
select t_eq('Stranger in another circle gets nothing', cardinality(t_notes('Stranger')), 0);
select t_eq('pushes went to Expo', (select count(*)::int from net.sent), 0); -- no tokens registered yet

-- Mom's drive ends after she sits still at home; Ava is recorded as passenger
select t_report('Mom', array[[40.0000, -75.0000, 0, 5500]]);
select t_report('Ava', array[[40.0002, -75.0001, 0, 5500]]);
select t_eq('Mom trip saved with Ava as passenger',
  (select passengers = array[t_id('Ava')] and status = 'done' and distance_m between 3000 and 3600
   from trips where user_id = t_id('Mom') order by started_at desc limit 1), true);
select t_eq('Mom no longer driving', (select is_driving from member_locations where user_id = t_id('Mom')), false);
select t_clear();

-- ---------------------------------------------------------------- 2. alone
-- Dad drives Home -> Shop alone. Mom & Ava are home and DO get told (they're not with him).
insert into push_tokens (token, user_id) values ('ExponentPushToken[mom]', t_id('Mom'));
select t_drive('Dad', 40.0001, -75.0001, 40.0000, -74.9700, 5000, 10, 20);
select t_eq('two alerts for Dad alone', t_flush(), 2);
select t_eq('Mom told Dad left & arrived', t_notes('Mom'), array['Dad left Home', 'Dad arrived at Shop']);
select t_eq('Ava told too', cardinality(t_notes('Ava')), 2);
select t_eq('Dad not told about himself', cardinality(t_notes('Dad')), 0);
select t_eq('push sent to Mom''s device', (select count(*)::int from net.sent, jsonb_array_elements(body) m
                                          where m->>'to' = 'ExponentPushToken[mom]'), 2);
select t_report('Dad', array[[40.0000, -74.9700, 0, 4500]]);
select t_eq('Dad solo trip has no passengers',
  (select passengers from trips where user_id = t_id('Dad') order by started_at desc limit 1), '{}'::uuid[]);
select t_clear();

-- ---------------------------------------------------------------- 3. same car, one phone lags
-- Mom & Ava drive Home -> School. Ava's phone only uploads the first 9 points,
-- the alert goes out, then Ava's arrival uploads 8 minutes later: must stay silent.
select t_drive('Mom', 40.0000, -75.0000, 40.0300, -75.0000, 4000, 12, 20);
select t_drive('Ava', 40.0002, -75.0001, 40.0302, -75.0001, 3995, 12, 20, 1, 9);
select t_flush();
select t_eq('Dad: grouped leave + arrive incl. lagging Ava', t_notes('Dad'),
  array['Ava & Mom left Home together', 'Ava & Mom arrived at School together']);
select t_drive('Ava', 40.0002, -75.0001, 40.0302, -75.0001, 3995, 12, 20, 10, 12);
select t_eq('Ava late arrival event recorded', (select count(*)::int from place_events
  where user_id = t_id('Ava') and event_type = 'arrive' and status = 'pending'), 1);
select t_flush();
select t_eq('late arrival suppressed, Dad still has 2 alerts', cardinality(t_notes('Dad')), 2);
select t_eq('event marked suppressed', (select count(*)::int from place_events
  where user_id = t_id('Ava') and status = 'suppressed'), 1);
select t_clear();

-- ---------------------------------------------------------------- 4. same moment, separate cars
-- Mom (from School) and Dad (from Shop) pull into Home within a minute of each other.
-- They see each other arrive, so neither is told; Ava (at School) and Ben are told once.
select t_drive('Mom', 40.0300, -75.0000, 40.0000, -75.0000, 3000, 12, 20);
select t_drive('Dad', 40.0000, -74.9700, 40.0000, -75.0000, 2980, 10, 25);
select t_flush();
select t_eq('Ava gets combined arrival', (select count(*)::int from notifications
  where user_id = t_id('Ava') and body = 'Dad & Mom arrived at Home together'), 1);
select t_eq('Mom not told about Dad arriving', (select count(*)::int from notifications
  where user_id = t_id('Mom') and body like '%arrived at Home%'), 0);
select t_eq('Dad not told about Mom arriving', (select count(*)::int from notifications
  where user_id = t_id('Dad') and body like '%arrived at Home%'), 0);
select t_clear();

-- ---------------------------------------------------------------- 5. per-person place prefs
select t_as(t_id('Dad'));
insert into place_alert_prefs (user_id, place_id, subject_id, notify_arrive, notify_leave)
values (t_id('Dad'), (select id from places where name = 'Park'), t_id('Ben'), false, true);
select t_drive('Ben', 40.1000, -75.1000, 40.0000, -75.0235, 2000, 20, 30);
select t_flush();
select t_eq('Mom told Ben arrived at Park', t_notes('Mom'), array['Ben arrived at Park']);
select t_eq('Dad muted Ben@Park arrivals', cardinality(t_notes('Dad')), 0);
select t_clear();

-- ---------------------------------------------------------------- 6. low battery
select t_report('Ben', array[[40.0000, -75.0235, 0, 1000]], 0.12);
select t_eq('low battery alert to family', t_notes('Mom', 'battery'), array['Ben''s phone is at 12%']);
select t_report('Ben', array[[40.0000, -75.0235, 0, 900]], 0.10);
select t_eq('low battery only alerts once', cardinality(t_notes('Mom', 'battery')), 1);
select t_clear();

-- ---------------------------------------------------------------- 7. GPS drift doesn't flap
select t_report('Ben', array[[40.0015, -75.0235, 0, 800], [40.0000, -75.0235, 0, 790], [40.0016, -75.0235, 0, 780]]);
select t_eq('drift at the edge produces no events', (select count(*)::int from place_events
  where user_id = t_id('Ben') and status = 'pending'), 0);
-- inaccurate fix far away doesn't trigger leave
select report_locations(jsonb_build_array(jsonb_build_object('lat', 40.02, 'lng', -75.0235, 'accuracy', 900,
  't', extract(epoch from now() - interval '700 seconds') * 1000)));
select t_eq('inaccurate fix ignored for places', (select count(*)::int from place_events
  where user_id = t_id('Ben') and status = 'pending'), 0);

-- one far-away glitch fix, then back at the place: not a departure
select t_report('Ben', array[[40.05, -75.0235, 0, 500]]);
select t_eq('a single far fix is not leaving', (select count(*)::int from place_events where user_id = t_id('Ben') and status = 'pending'), 0);
select t_eq('...he is no longer shown at the place (precise fix far away)', (select place_id is null from member_locations where user_id = t_id('Ben')), true);
select t_report('Ben', array[[40.0000, -75.0235, 0, 480]]);
select t_eq('back at the place: still nothing', (select count(*)::int from place_events where user_id = t_id('Ben') and status = 'pending'), 0);
-- genuinely gone: two fixes far outside, 40 s apart
select t_report('Ben', array[[40.05, -75.0235, 0, 100], [40.0502, -75.0235, 0, 60]]);
select t_eq('two far fixes over time is leaving', (select count(*)::int from place_events where user_id = t_id('Ben') and event_type = 'leave' and status = 'pending'), 1);
delete from place_events where user_id = t_id('Ben');
select t_clear();
-- a phone going quiet changes nothing (nothing runs on silence)
select t_eq('last spot kept without new fixes', (select count(*)::int from member_locations where user_id = t_id('Ben')), 1);

-- ---------------------------------------------------------------- 8. pause sharing
update profiles set sharing_paused = true where id = t_id('Ben');
select t_report('Ben', array[[41, -76, 0, 600]]);
select t_eq('paused user location not stored',
  (select lat from member_locations where user_id = t_id('Ben')) < 41, true);
update profiles set sharing_paused = false where id = t_id('Ben');

-- ---------------------------------------------------------------- 9. SOS / check-in / chat / ping
select t_as(t_id('Ava'));
select send_sos(40.03, -75.0, null);
select t_eq('SOS reaches all 3 others', (select count(*)::int from notifications where kind = 'sos'), 3);
select t_eq('SOS is urgent push', (select bool_and(m->>'channelId' = 'sos') from net.sent, jsonb_array_elements(body) m), true);
select check_in((select circle_id from circle_members where user_id = t_id('Ava')), 40.03, -75.0, null);
select t_eq('check-in reaches 3', (select count(*)::int from notifications where kind = 'checkin'), 3);
update profiles set notify_chat = false where id = t_id('Ben');
insert into messages (circle_id, user_id, body)
values ((select circle_id from circle_members where user_id = t_id('Ava')), t_id('Ava'), 'Pick me up at 5?');
select t_eq('chat push to opted-in members', (select count(*)::int from notifications where kind = 'chat'), 2);
select ping_member(t_id('Mom'));
select t_eq('ping reaches Mom', t_notes('Mom', 'ping'), array['Tap to check in and share where you are.']);
select t_clear();

-- ---------------------------------------------------------------- 9b. highway, sparse + out-of-phase fixes
-- Mom & Ava on the highway at ~30 m/s; each phone reports every 30 s, 15 s apart.
-- Raw fixes are ~450 m apart, interpolation must still see them as one car.
select t_clear();
select t_drive('Mom', 40.0300, -75.0000, 40.0000, -74.9700, 2400, 6, 30);   -- School -> Shop
select t_drive('Ava', 40.0300, -75.0000, 40.0000, -74.9700, 2385, 6, 30);
select t_flush();
select t_eq('highway co-travel detected', (select count(*)::int from notifications
  where user_id = t_id('Dad') and body = 'Ava & Mom arrived at Shop together'), 1);
select t_eq('Mom not told about Ava on highway', (select count(*)::int from notifications
  where user_id = t_id('Mom') and kind = 'place'), 0);
-- and two separate cars 15 km apart are NOT together
select t_eq('far-apart drivers are not companions', (select travelled_together(t_id('Mom'), t_id('Ben'),
  now() - interval '3 hours', now())), false);
select t_clear();

-- ---------------------------------------------------------------- 9c. walking / running / cycling / driving
-- Mom wants "drive started" alerts; only real drives may trigger them.
update profiles set notify_drives = true where id = t_id('Mom');

-- Ava walks 1.2 km at ~1.4 m/s (fixes every 30 s)
select t_report('Ava', array[[40.0000, -74.9700, 0, 1990]]);
select t_drive('Ava', 40.0000, -74.9700, 40.0108, -74.9700, 1950, 30, 30);
select t_eq('Ava shown as walking', (select activity from member_locations where user_id = t_id('Ava')), 'walking');
select t_eq('walking is not driving', (select is_driving from member_locations where user_id = t_id('Ava')), false);
select t_report('Ava', array[[40.0108, -74.9700, 0, 760]]);
select t_eq('Ava''s walk saved as a walk',
  (select mode || ':' || (distance_m between 1000 and 1400)::text from trips where user_id = t_id('Ava') order by started_at desc limit 1), 'walk:true');
select t_eq('Ava still after the walk', (select activity from member_locations where user_id = t_id('Ava')), 'still');

-- Mom runs 2 km at ~3 m/s
select t_report('Mom', array[[40.0000, -74.9700, 0, 1990]]);
select t_drive('Mom', 40.0000, -74.9700, 39.9820, -74.9700, 1950, 23, 30);
select t_eq('Mom shown as running', (select activity from member_locations where user_id = t_id('Mom')), 'running');
select t_report('Mom', array[[39.9820, -74.9700, 0, 1000]]);
select t_eq('Mom''s run saved as a run', (select mode from trips where user_id = t_id('Mom') order by started_at desc limit 1), 'run');

-- Dad cycles 4 km at ~5.6 m/s, then drives 7 km
select t_report('Dad', array[[40.0000, -75.0000, 0, 1990]]);
select t_drive('Dad', 40.0000, -75.0000, 40.0360, -75.0000, 1950, 25, 30);
select t_eq('Dad shown as cycling', (select activity from member_locations where user_id = t_id('Dad')), 'cycling');
select t_eq('cycling sends no "started driving" alert', cardinality(t_notes('Mom', 'drive')), 0);
select t_report('Dad', array[[40.0360, -75.0000, 0, 900]]);
select t_eq('Dad''s ride saved as cycling', (select mode from trips where user_id = t_id('Dad') order by started_at desc limit 1), 'cycle');
select t_drive('Dad', 40.0360, -75.0000, 40.1000, -75.0000, 860, 15, 20);
select t_eq('Dad shown as driving', (select activity || ':' || is_driving::text from member_locations where user_id = t_id('Dad')), 'driving:true');
select t_flush_drives();
select t_eq('real drive alerts Mom once', t_notes('Mom', 'drive'), array['Dad started driving']);
select t_report('Dad', array[[40.1000, -75.0000, 0, 300]]);
select t_eq('Dad''s drive saved as driving', (select mode from trips where user_id = t_id('Dad') order by started_at desc limit 1), 'drive');

-- GPS drift indoors (±25 m, fake speeds) never becomes a journey
select t_report('Ava', array[
  [40.01100, -74.97000, 0.9, 700], [40.01060, -74.97020, 0.9, 680], [40.01095, -74.96985, 1.1, 660],
  [40.01070, -74.97010, 0.8, 640], [40.01105, -74.97000, 1.0, 620], [40.01065, -74.96990, 0.9, 600]]);
select t_eq('drift creates no journey', (select count(*)::int from trips where user_id = t_id('Ava') and started_at > now() - interval '12 minutes'), 0);
select t_eq('drift shows as still', (select activity from member_locations where user_id = t_id('Ava')), 'still');
update profiles set notify_drives = false where id = t_id('Mom');
select t_clear();

-- ---------------------------------------------------------------- 10. row level security
reset role;
set role authenticated;
select t_as(t_id('Stranger'));
select t_eq('stranger sees only own location rows', (select count(*)::int from member_locations), 0);
select t_eq('stranger sees no Smith places', (select count(*)::int from places), 0);
select t_eq('stranger sees only own profile', (select count(*)::int from profiles), 1);
select t_as(t_id('Dad'));
select t_eq('Dad sees all 4 family locations', (select count(*)::int from member_locations), 4);
select t_eq('Dad sees family chat', (select count(*)::int from messages) > 0, true);
-- nicknames: private to the person who set them, only for people in your circles
select t_as(t_id('Dad'));
insert into member_nicknames (subject_id, nickname) values (t_id('Mom'), 'Mum');
select t_eq('Dad sees his nickname for Mom', (select nickname from member_nicknames where subject_id = t_id('Mom')), 'Mum');
select t_as(t_id('Mom'));
select t_eq('Mom can''t see what Dad calls her', (select count(*)::int from member_nicknames), 0);
select t_as(t_id('Dad'));
do $$ begin
  insert into member_nicknames (subject_id, nickname) values (t_id('Stranger'), 'Nope');
  raise exception 'FAIL: nickname for someone outside your circles';
exception when insufficient_privilege then raise notice 'ok  can''t nickname people outside your circles';
end $$;
-- live mode: phones speed up while a family member has the app open
select t_eq('nobody watching at first', circle_watched(), false);
select t_as(t_id('Mom'));
select set_watching();
select t_as(t_id('Dad'));
select t_eq('Dad sees Mom watching', circle_watched(), true);
select t_as(t_id('Mom'));
select t_eq('your own watching does not count', circle_watched(), false);
select t_as(t_id('Dad'));
-- support inbox: report in the app → email to the developer → reply page → notification
insert into feedback (kind, message, app_version, device) values ('bug', 'Map stays blank', 'Family Hub 1.1.0', 'Pixel 7 · Android 15');
select t_eq('reporter sees own report', (select count(*)::int from feedback), 1);
do $$ begin
  insert into feedback (user_id, kind, message) values (t_id('Mom'), 'idea', 'pretending to be Mom');
  raise exception 'FAIL: feedback sent as someone else';
exception when insufficient_privilege then raise notice 'ok  feedback can''t be sent as someone else';
end $$;
do $$ begin
  perform count(*) from feedback_tokens;
  raise exception 'FAIL: reply secrets readable';
exception when insufficient_privilege then raise notice 'ok  reply-link secrets are not readable in the app';
end $$;
select t_as(t_id('Mom'));
select t_eq('others can''t see your report', (select count(*)::int from feedback), 0);
do $$ begin
  insert into feedback_messages (feedback_id, body) values ((select max(id) from feedback), 'butting in');
  raise exception 'FAIL: wrote into someone else''s report';
exception when insufficient_privilege then raise notice 'ok  can''t write into someone else''s report';
end $$;
reset role;
select t_eq('report emailed to the developer',
  (select count(*)::int from net.sent where url = 'https://formsubmit.co/ajax/' || support_inbox()
     and body->>'Message' = 'Map stays blank' and body->>'From' = 'Dad' and body->>'Reply or mark as fixed' like '%/reply/?id=%&t=%'), 1);
do $$
declare fid bigint := (select id from feedback where message = 'Map stays blank'); tok uuid; r jsonb;
begin
  tok := (select token from feedback_tokens where feedback_id = fid);
  perform set_config('request.jwt.claim.sub', '', false);  -- the reply page has no login
  set local role anon;
  begin
    perform support_thread(fid, gen_random_uuid());
    raise exception 'FAIL: wrong link accepted';
  exception when sqlstate '28000' then raise notice 'ok  reply page rejects a wrong link';
  end;
  r := support_thread(fid, tok);
  perform t_eq('reply page shows the report', r->>'message' || ' / ' || (r->>'from'), 'Map stays blank / Dad');
  perform support_reply(fid, tok, 'Fixed in today''s update', 'fixed');
  reset role;
  perform t_eq('report marked fixed', (select status from feedback where id = fid), 'fixed');
  perform t_eq('reporter notified', (select title || ' | ' || body from notifications where user_id = t_id('Dad') and kind = 'support'),
    'Your bug report is fixed ✅ | Fixed in today''s update');
  perform t_eq('notification opens the report', (select (data->>'feedback_id')::bigint from notifications where user_id = t_id('Dad') and kind = 'support'), fid);
end $$;
set role authenticated;
select t_as(t_id('Dad'));
select t_eq('reporter sees the reply', (select body from feedback_messages where from_team), 'Fixed in today''s update');
insert into feedback_messages (feedback_id, body) values ((select id from feedback where message = 'Map stays blank'), 'Still blank on my tablet');
do $$ begin
  insert into feedback_messages (feedback_id, body, from_team) values ((select id from feedback where message = 'Map stays blank'), 'I am the team', true);
  raise exception 'FAIL: reporter posted as the team';
exception when insufficient_privilege then raise notice 'ok  reporters can''t post as the team';
end $$;
select t_eq('follow-up reopens the report', (select status from feedback where message = 'Map stays blank'), 'open');
insert into feedback (kind, message) select 'idea', 'idea ' || i from generate_series(1, 9) i;
do $$ begin
  insert into feedback (kind, message) values ('idea', 'one too many');
  raise exception 'FAIL: no daily limit';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok  reports limited to 10 a day';
end $$;
reset role;
set fh.no_email = on;
select set_config('request.jwt.claim.sub', '', false);  -- not on behalf of anyone
insert into feedback (kind, message) values ('idea', 'added by maintenance');
reset fh.no_email;
select t_eq('maintenance reports are not emailed', (select count(*)::int from net.sent where body->>'Message' = 'added by maintenance'), 0);
select t_eq('follow-up emailed too', (select count(*)::int from net.sent where body->>'_subject' = 'Dad added details to their bug report · Family Hub'), 1);
set role authenticated;
select t_as(t_id('Dad'));
-- chat: delete own messages, admins delete any, clear for me / for everyone
select t_as(t_id('Ava'));
do $$ declare n int; begin
  delete from messages where user_id = t_id('Ava') and kind = 'text';
  get diagnostics n = row_count;
  perform t_eq('Ava deletes her own message', n, 1);
  delete from messages where user_id <> t_id('Ava');
  get diagnostics n = row_count;
  perform t_eq('Ava cannot delete someone else''s message', n, 0);
end $$;
select clear_chat((select circle_id from circle_members where user_id = t_id('Ava') limit 1), false);
select t_eq('clear for me only marks Ava', (select count(*)::int from circle_members where chat_cleared_at is not null), 1);
do $$ begin
  perform clear_chat((select circle_id from circle_members where user_id = t_id('Ava') limit 1), true);
  raise exception 'FAIL: non-admin cleared the chat for everyone';
exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'ok  only admins can clear the chat for everyone';
end $$;
select t_as(t_id('Mom'));
select clear_chat((select circle_id from circle_members where user_id = t_id('Mom') limit 1), true);
select t_eq('admin cleared the chat (only the note remains)', (select string_agg(kind || ':' || body, ',') from messages), 'system:Mom cleared the chat');
select t_as(t_id('Dad'));
do $$ begin
  insert into messages (circle_id, user_id, kind, body)
  values ((select circle_id from circle_members limit 1), t_id('Dad'), 'sos', 'fake');
  raise exception 'FAIL: forged SOS allowed';
exception when insufficient_privilege or check_violation then raise notice 'ok  cannot forge SOS rows';
end $$;
do $$ begin
  perform flush_place_events();
  raise exception 'FAIL: app can call internal function';
exception when insufficient_privilege then raise notice 'ok  internal functions not callable';
end $$;
do $$ begin
  insert into member_locations (user_id, lat, lng, updated_at) values (t_id('Mom'), 0, 0, now());
  raise exception 'FAIL: can spoof location';
exception when insufficient_privilege then raise notice 'ok  cannot spoof another member''s location';
end $$;
reset role;

-- ---------------------------------------------------------------- 7b. coarse fixes (cell/wifi, 200 m) don't flap
select t_clear();
delete from place_events;
select t_report('Mom', array[[40.0000, -75.0000, 0, 200]]);
delete from place_events;
select t_as(t_id('Mom'));
-- coarse (accuracy 200) cell/wifi fixes hundreds of metres away, minutes apart
select report_locations(jsonb_build_array(
  jsonb_build_object('lat', 40.004, 'lng', -75.004, 'accuracy', 200, 'speed', 0, 't', extract(epoch from now() - interval '150 seconds') * 1000),
  jsonb_build_object('lat', 40.0045, 'lng', -75.0045, 'accuracy', 200, 'speed', 0, 't', extract(epoch from now() - interval '100 seconds') * 1000),
  jsonb_build_object('lat', 40.004, 'lng', -75.004, 'accuracy', 200, 'speed', 0, 't', extract(epoch from now() - interval '50 seconds') * 1000)));
select t_eq('coarse fixes never cause place events', (select count(*)::int from place_events where user_id = t_id('Mom')), 0);
select t_eq('...and don''t move her off her precise spot', (select round(lat::numeric, 3) from member_locations where user_id = t_id('Mom')), 40.000);
select t_eq('...she still shows at Home', (select place_id is not null from member_locations where user_id = t_id('Mom')), true);
select t_clear();
delete from place_events;

-- ---------------------------------------------------------------- 7c. one far precise fix: not "At Home" any more, no alert yet
select t_clear();
delete from place_events;
select t_report('Mom', array[[40.0000, -75.0000, 0, 150]]);
select t_report('Mom', array[[40.0054, -75.0000, 0, 100]]);
select t_eq('far precise fix: no longer shown at the place', (select place_id is null from member_locations where user_id = t_id('Mom')), true);
select t_eq('...but no leave alert from a single fix', (select count(*)::int from place_events where user_id = t_id('Mom')), 0);
select t_report('Mom', array[[40.0000, -75.0000, 0, 5]]);
select t_eq('back home: shown at the place again', (select place_id is not null from member_locations where user_id = t_id('Mom')), true);
select t_eq('...and no arrive alert either', (select count(*)::int from place_events where user_id = t_id('Mom')), 0);
select t_clear();
delete from place_events;

-- ---------------------------------------------------------------- 7d. a bad point never blocks a batch
select t_clear();
select t_as(t_id('Mom'));
select t_eq('batch with junk points still accepts the good ones',
  (report_locations(jsonb_build_array(
     jsonb_build_object('lat', 'abc', 'lng', -75, 't', extract(epoch from now() - interval '40 seconds') * 1000),
     jsonb_build_object('lng', -75, 't', extract(epoch from now() - interval '35 seconds') * 1000),
     to_jsonb('just a string'::text),
     jsonb_build_object('lat', 40.0001, 'lng', -75.0001, 'accuracy', 8, 'speed', null, 'heading', null, 'alt', null, 't', extract(epoch from now()) * 1000)  -- exactly what the phone sends when GPS has no speed/heading/altitude
  ), 0.5, false, null))->>'accepted', '1');
select t_eq('...and Mom moved to the good point', (select round(lat::numeric, 4) from member_locations where user_id = t_id('Mom')), 40.0001);
select t_eq('empty batch is fine', (report_locations('[]'::jsonb))->>'accepted', '0');
select t_clear();
delete from place_events;

-- ---------------------------------------------------------------- 10b. join codes
do $$
declare cid uuid := (select id from circles where name = 'The Smiths'); code text; r circles%rowtype; i int;
begin
  perform t_as(t_user('Grandma'));
  r := join_circle('000000');
  perform t_eq('wrong code returns nothing', r.id is null, true);
  update circles set invite_expires_at = now() - interval '1 minute' where id = cid;
  r := join_circle((select invite_code from circles where id = cid));
  perform t_eq('expired code rejected', r.id is null, true);
  perform t_as(t_id('Mom'));
  select g.code into code from get_invite(cid) g;
  perform t_eq('get_invite issues a fresh code', code ~ '^[0-9]{6}$' and code is not null, true);
  perform t_as(t_id('Grandma'));
  r := join_circle(code);
  perform t_eq('fresh code joins', r.id, cid);
  perform t_eq('family told Grandma joined', (select count(*)::int from notifications where kind = 'join'), 4);
  perform t_as(t_user('Guesser'));
  for i in 1..10 loop perform join_circle('11111' || i % 10); end loop;
  begin
    perform join_circle(code);
    raise exception 'FAIL: brute force not limited';
  exception when raise_exception then
    if sqlerrm like 'FAIL%' then raise; end if;
    raise notice 'ok  guessing limited to 10 per hour';
  end;
end $$;
select t_clear();

-- ---------------------------------------------------------------- 10c. two phones, one account
reset role;
select t_clear();
delete from place_events;
set role authenticated;
select t_as(t_id('Dad'));
select t_eq('first phone is active', device_status('dad-phone-1', 'Pixel 8')->>'state', 'active');
select t_eq('second phone starts on standby', device_status('dad-phone-2', 'Galaxy S24')->>'state', 'standby');
select t_eq('standby phone knows which phone is active', device_status('dad-phone-2')->>'active_label', 'Pixel 8');
select t_eq('standby phone can''t share location',
  report_locations(jsonb_build_array(jsonb_build_object('lat', 41.5, 'lng', -76.5, 'accuracy', 10, 't', extract(epoch from now()) * 1000)), null, null, 'dad-phone-2')->>'device', 'standby');
select t_eq('...so Dad hasn''t moved', (select lat from member_locations where user_id = t_id('Dad')) < 41.4, true);
-- one tap: the second phone (somewhere else entirely) takes over
select use_this_device('dad-phone-2');
select t_eq('second phone is now active', device_status('dad-phone-2')->>'state', 'active');
select report_locations(jsonb_build_array(
  jsonb_build_object('lat', 41.5, 'lng', -76.5, 'accuracy', 10, 'speed', 0, 't', extract(epoch from now() - interval '20 seconds') * 1000),
  jsonb_build_object('lat', 41.5001, 'lng', -76.5, 'accuracy', 10, 'speed', 0, 't', extract(epoch from now()) * 1000)), null, null, 'dad-phone-2');
select t_eq('Dad now shows where the second phone is', (select round(lat::numeric, 2) from member_locations where user_id = t_id('Dad')), 41.50);
reset role;
select t_eq('switching phones sends no alerts', (select count(*)::int from place_events where user_id = t_id('Dad')), 0);
select t_eq('switching phones makes no journey', (select count(*)::int from trips where user_id = t_id('Dad') and started_at > now() - interval '1 minute'), 0);
select t_eq('nobody notified', (select count(*)::int from notifications where data->>'user_id' = t_id('Dad')::text or data->'users' ? t_id('Dad')::text), 0);
set role authenticated;
select t_as(t_id('Dad'));
select t_eq('old phone is now on standby', report_locations('[]'::jsonb, null, null, 'dad-phone-1')->>'device', 'standby');
select t_eq('a brand-new unregistered phone is standby, never "removed"', report_locations('[]'::jsonb, null, null, 'dad-phone-new')->>'device', 'standby');
-- replace: the first phone takes over for good and the other is forgotten
select use_this_device('dad-phone-1', true);
select t_eq('replaced phone is told it was removed', device_status('dad-phone-2', null, true)->>'state', 'removed');
select t_eq('only one phone left', (select count(*)::int from user_devices), 1);
-- a reinstall: the old phone hasn't been used for days, so the new one just takes over
reset role;
update user_devices set last_seen = now() - interval '4 days';
set role authenticated;
select t_as(t_id('Dad'));
select t_eq('a phone unused for days is replaced by the new one', device_status('dad-phone-3', 'Pixel 9')->>'state', 'active');
select t_eq('...but a recently used phone is not pushed aside', device_status('dad-phone-5', 'Galaxy')->>'state', 'standby');

reset role;
select t_clear();
delete from place_events;

-- ---------------------------------------------------------------- 10d. flights
select t_clear();
delete from place_events;
-- Grandma flies (phone online): taxi at the airport, then 230 m/s
select t_report('Grandma', array[[39.87, -75.24, 0, 1800], [39.87, -75.2405, 5, 1700], [40.3, -75.0, 230, 1500], [40.6, -74.8, 230, 1440]]);
select t_eq('take-off detected', (select in_air from flight_state where user_id = t_id('Grandma')), true);
select t_eq('shown as flying', (select activity from member_locations where user_id = t_id('Grandma')), 'flying');
select t_eq('a GPS glitch earlier (Ben) was not a flight', (select count(*)::int from trips where user_id = t_id('Ben') and mode = 'fly') + (select count(*)::int from flight_state where user_id = t_id('Ben') and in_air), 0);
select t_eq('family told she took off', (select count(*)::int from notifications where kind = 'flight' and title like '%took off%'), (select count(*)::int - 1 from circle_members where circle_id = (select circle_id from circle_members where user_id = t_id('Grandma') limit 1)));
select t_eq('a plane is not a drive', (select count(*)::int from notifications where kind = 'drive'), 0);
select t_report('Grandma', array[[42.0, -73.0, 230, 900], [42.36, -71.01, 10, 600], [42.3605, -71.0101, 3, 450], [42.361, -71.0102, 0, 300]]);
select t_eq('landed', (select in_air from flight_state where user_id = t_id('Grandma')), false);
select t_eq('family told she landed', (select count(*)::int from notifications where kind = 'flight' and title like '%has landed%'), (select count(*)::int - 1 from circle_members where circle_id = (select circle_id from circle_members where user_id = t_id('Grandma') limit 1)));
select t_eq('flight saved as one journey', (select count(*)::int from trips where user_id = t_id('Grandma') and mode = 'fly'), 1);
select t_eq('no stray drives from the flight', (select count(*)::int from trips where user_id = t_id('Grandma') and mode <> 'fly'), 0);
select t_eq('back to still after landing', (select activity from member_locations where user_id = t_id('Grandma')), 'still');
select t_eq('still no drive alerts', (select count(*)::int from notifications where kind = 'drive'), 0);
-- phone off the whole way: London, then New York three hours later
select t_as(t_user('Traveller'));
select t_report('Traveller', array[[51.47, -0.45, 0, 10800]]);
select t_report('Traveller', array[[40.64, -73.78, 0, 60]]);
select t_eq('a flight with the phone off is recognised', (select count(*)::int from trips where user_id = t_id('Traveller') and mode = 'fly'), 1);
select t_eq('...and not as a 5,500 km drive', (select count(*)::int from trips where user_id = t_id('Traveller') and mode <> 'fly'), 0);
-- a fast motorway drive is not a flight
select t_report('Mom', array[[40.0, -75.0, 33, 400], [40.02, -75.0, 34, 340]]);
select t_eq('fast driving is not flying', (select count(*)::int from flight_state where user_id = t_id('Mom') and in_air), 0);
select t_clear();
delete from place_events;

-- ---------------------------------------------------------------- 10e. live ETA
select t_clear();
set role authenticated;
select t_as(t_id('Mom'));
insert into eta_watches (circle_id, subject_id, dest_name, dest_lat, dest_lng)
values ((select id from circles where name = 'The Smiths'), t_id('Dad'), 'Train station', 40.10, -75.10);
select t_eq('ETA set', (select count(*)::int from eta_watches where active), 1);
select t_as(t_id('Ava'));
select t_eq('the family sees it', (select dest_name from eta_watches where active), 'Train station');
update eta_watches set eta_seconds = 600, distance_m = 8000, computed_at = now() where active;
select t_eq('anyone in the family can refresh the number', (select eta_seconds from eta_watches where active), 600);
select t_as(t_id('Stranger'));
select t_eq('outsiders don''t', (select count(*)::int from eta_watches), 0);
do $$ begin
  insert into eta_watches (circle_id, subject_id, dest_name, dest_lat, dest_lng)
  values ((select id from circles where name = 'The Smiths'), t_id('Dad'), 'x', 1, 1);
  raise exception 'FAIL: outsider set an ETA';
exception when insufficient_privilege then raise notice 'ok  outsiders can''t set ETAs';
end $$;
reset role;
select t_report('Dad', array[[40.0999, -75.1001, 0, 30]]);
select t_eq('arrival ends the ETA', (select arrived_at is not null and not active from eta_watches order by created_at desc limit 1), true);
select t_eq('whoever set it is told', (select title from notifications where kind = 'eta' and user_id = t_id('Mom')), 'Dad has arrived');
select t_clear();
delete from place_events;

-- ---------------------------------------------------------------- 10f. private chats
select t_clear();
set role authenticated;
select t_as(t_id('Mom'));
insert into messages (circle_id, user_id, to_user, body) values ((select id from circles where name = 'The Smiths'), t_id('Mom'), t_id('Dad'), 'secret surprise party');
select t_eq('sender sees the private message', (select count(*)::int from messages where body = 'secret surprise party'), 1);
select t_as(t_id('Dad'));
select t_eq('recipient sees it', (select count(*)::int from messages where body = 'secret surprise party'), 1);
select t_as(t_id('Ava'));
select t_eq('others in the circle do not', (select count(*)::int from messages where body = 'secret surprise party'), 0);
do $$ begin
  insert into messages (circle_id, user_id, to_user, body) values ((select id from circles where name = 'The Smiths'), t_id('Ava'), t_id('Stranger'), 'x');
  raise exception 'FAIL: private message to someone outside the circle';
exception when insufficient_privilege then raise notice 'ok  can''t message people outside the circle';
end $$;
reset role;
select t_eq('only the recipient is notified', (select string_agg(u.display_name, ',') from notifications n join profiles u on u.id = n.user_id where n.kind = 'chat' and n.body = 'secret surprise party'), 'Dad');
select t_eq('notification says private', (select title from notifications where body = 'secret surprise party'), 'Mom (private)');
set role authenticated;
select t_as(t_id('Mom'));
select clear_chat((select id from circles where name = 'The Smiths'), true);
reset role;
select t_eq('clearing the group chat keeps private chats', (select count(*)::int from messages where body = 'secret surprise party'), 1);
select t_clear();
delete from messages where body = 'secret surprise party';

-- ---------------------------------------------------------------- 10g. noisy real-world days
-- A phone at home all morning, drives to school, stays, drives back. The GPS wobbles by ~10 m and a share of the
-- fixes are coarse cell/wifi readings that land far away. Exactly 4 place events must come out (leave, arrive,
-- leave, arrive), nothing else.
create function t_day(p_name text, p_watcher text, p_radius int, p_coarse double precision, p_off double precision,
                      p_acc_lo real, p_acc_hi real, p_seed double precision) returns void language plpgsql as $$
declare
  me uuid := t_user(p_name); other uuid := t_user(p_watcher); c circles%rowtype;
  base timestamptz := now() - interval '6 hours';
  sec int := 0; arr jsonb := '[]'; n int := 0; lat double precision; lng double precision; acc real; spd real;
  i int; ph text[] := array['home','drive_out','school','drive_back','home2']; ph_len int[] := array[10800, 300, 7200, 300, 3600];
  zlat double precision := 40.000; zlng double precision := -75.000; slat double precision := 40.030; slng double precision := -75.000;
  t int; step int; f double precision;
begin
  perform setseed(p_seed);
  perform t_as(me); c := create_circle(p_name || ' family');
  perform t_as(other); perform join_circle(c.invite_code);
  perform t_as(me);
  insert into places (circle_id, name, lat, lng, radius, created_by) values
    (c.id, 'Home', zlat, zlng, p_radius, me), (c.id, 'School', slat, slng, p_radius, me);
  for i in 1..array_length(ph, 1) loop
    t := 0; step := case when ph[i] like 'drive%' then 10 else 60 end;
    while t < ph_len[i] loop
      f := t::double precision / ph_len[i];
      spd := 0;
      if ph[i] = 'drive_out' then lat := zlat + (slat - zlat) * f; lng := zlng; spd := 11 + random() * 2;
      elsif ph[i] = 'drive_back' then lat := slat - (slat - zlat) * f; lng := slng; spd := 11 + random() * 2;
      elsif ph[i] = 'school' then lat := slat; lng := slng;
      else lat := zlat; lng := zlng; end if;
      lat := lat + (random() - 0.5) * 0.00018;
      lng := lng + (random() - 0.5) * 0.00018;
      acc := 8 + random() * 17;
      if ph[i] not like 'drive%' and random() < p_coarse then
        lat := lat + (random() - 0.5) * 2 * p_off; lng := lng + (random() - 0.5) * 2 * p_off; acc := p_acc_lo + random() * (p_acc_hi - p_acc_lo);
      end if;
      arr := arr || jsonb_build_object('lat', lat, 'lng', lng, 'accuracy', acc, 'speed', spd, 'alt', 60,
                                       't', extract(epoch from base + make_interval(secs => sec)) * 1000);
      n := n + 1; sec := sec + step; t := t + step;
      if n = 40 then perform report_locations(arr, 0.6, false); arr := '[]'; n := 0; end if;
    end loop;
  end loop;
  if n > 0 then perform report_locations(arr, 0.6, false); end if;
  update place_events set created_at = now() - interval '5 minutes' where status = 'pending';
  perform flush_place_events();
end $$;

select t_clear();
delete from place_events;
select t_day('Zoe', 'Zed', 150, 0.06, 0.012, 150, 450, 0.42);
select t_eq('noisy day (150 m zone): exactly four place events', (select count(*)::int from place_events where user_id = t_id('Zoe')), 4);
select t_eq('...in the right order', (select string_agg(pl.name || ':' || e.event_type, ' ' order by e.occurred_at)
  from place_events e join places pl on pl.id = e.place_id where e.user_id = t_id('Zoe')), 'Home:leave School:arrive School:leave Home:arrive');
select t_eq('...Zed was told four times, no more', (select count(*)::int from notifications where user_id = t_id('Zed') and kind = 'place'), 4);
select t_eq('...two drives and nothing else', (select count(*)::int from trips where user_id = t_id('Zoe') and mode = 'drive'), 2);
select t_eq('...no phantom flights or walks', (select count(*)::int from trips where user_id = t_id('Zoe') and mode <> 'drive') + (select count(*)::int from flight_state where user_id = t_id('Zoe') and in_air), 0);
select t_eq('...she ends the day shown at Home', (select pl.name from member_locations ml join places pl on pl.id = ml.place_id where ml.user_id = t_id('Zoe')), 'Home');
select t_clear();
delete from place_events;

-- the hard case from a real phone: a small 70 m zone, and 30% of the fixes at home are 100-200 m "accurate" network
-- readings 330-440 m away (exactly what Amrit's phone produced)
select t_day('Yan', 'Yuri', 70, 0.30, 0.0035, 100, 200, 0.77);
select t_eq('small zone + constant coarse fixes: still exactly four events', (select count(*)::int from place_events where user_id = t_id('Yan')), 4);
select t_eq('...in the right order', (select string_agg(pl.name || ':' || e.event_type, ' ' order by e.occurred_at)
  from place_events e join places pl on pl.id = e.place_id where e.user_id = t_id('Yan')), 'Home:leave School:arrive School:leave Home:arrive');
select t_eq('...two drives only', (select count(*)::int from trips where user_id = t_id('Yan') and mode = 'drive'), 2);
select t_eq('...shown at Home at the end', (select pl.name from member_locations ml join places pl on pl.id = ml.place_id where ml.user_id = t_id('Yan')), 'Home');
select t_clear();
delete from place_events;

-- ---------------------------------------------------------------- 10b. native background sync
reset role;
select t_user('Nia'), t_user('Nan'), t_user('Nob');
do $$
declare c circles%rowtype; k text; k2 text; r jsonb; h uuid; ring jsonb; t timestamptz;
begin
  perform t_as(t_id('Nia')); c := create_circle('Natives');
  insert into places (circle_id, name, lat, lng, radius, created_by) values (c.id, 'Work', 41, -75, 150, t_id('Nia')) returning id into h;
  perform t_as(t_id('Nan')); perform join_circle(c.invite_code);
  perform device_status('nan-phone-1', 'moto', false);
  k := device_key('nan-phone-1');
  perform t_as(null); -- signed out: the phone's own key is all it has
  perform t_eq('wrong key is refused', device_sync('nope')->>'device', 'unknown');
  r := device_sync(k, jsonb_build_array(jsonb_build_object('lat', 40.5, 'lng', -75, 'accuracy', 8, 'speed', 0, 't', extract(epoch from now()) * 1000)), 0.5, false,
                   null, now(), now() - interval '1 minute', '[{"t": 1798464000000, "m": "start boot"}, {"bad": 1}, 7]');
  perform t_eq('phone key uploads without a session', r->>'accepted', '1');
  perform t_eq('...for the right person', (select lat from member_locations where user_id = t_id('Nan')), 40.5::double precision);
  perform t_eq('...keeps the service trail', (select count(*)::int from device_log where user_id = t_id('Nan')), 1);
  perform t_eq('...no ring waiting', r->>'ring', null);

  -- ring
  perform set_config('request.jwt.claim.sub', t_id('Nia')::text, true);
  r := ring_phone(t_id('Nan'));
  perform t_eq('ring: two left after the first', r->>'left', '2');
  perform t_eq('ring: tapping again does not use another', ring_phone(t_id('Nan'))->>'left', '2');
  ring := device_sync(k)->'ring';
  perform t_eq('ring: the phone is told, and by whom', ring->>'by', 'Nia');
  perform t_eq('ring: phone reports ringing', device_ring(k, (ring->>'id')::uuid, 'ringing'), 'ringing');
  perform t_eq('ring: not told twice', device_sync(k)->>'ring', null);
  perform set_config('request.jwt.claim.sub', t_id('Nia')::text, true);
  perform stop_ring((ring->>'id')::uuid);
  perform t_eq('ring: caller can stop it', device_ring(k, (ring->>'id')::uuid, 'check'), 'stopped');
  perform ring_phone(t_id('Nan')); update phone_rings set status = 'stopped' where status = 'waiting';
  perform ring_phone(t_id('Nan')); update phone_rings set status = 'stopped' where status = 'waiting';
  begin
    perform ring_phone(t_id('Nan')); raise exception 'FAIL fourth ring allowed';
  exception when others then perform t_eq('ring: fourth in a day is refused', sqlerrm like 'You can ring%', true); end;
  update phone_rings set created_at = created_at - interval '25 hours';
  perform t_eq('ring: three again the next day', rings_left(), 3);
  begin
    perform ring_phone(t_id('Nob')); raise exception 'FAIL ring outside family';
  exception when others then perform t_eq('ring: only your own family', sqlerrm, 'not allowed'); end;

  -- a new key replaces the old one, and a removed phone goes quiet
  perform set_config('request.jwt.claim.sub', t_id('Nan')::text, true);
  k2 := device_key('nan-phone-1');
  perform t_eq('old key stops working', device_sync(k)->>'device', 'unknown');
  perform set_config('request.jwt.claim.sub', t_id('Nan')::text, true);
  perform forget_device_key('nan-phone-1');
  perform t_eq('signed-out phone stops working', device_sync(k2)->>'device', 'unknown');

  -- no-show. Wednesday 6 Jan 2027, London = UTC
  t := '2027-01-06 09:00+00';
  delete from notifications;
  update member_locations set updated_at = t + interval '8 minutes' where user_id = t_id('Nan');
  insert into no_show_alerts (owner_id, subject_id, place_id, at_time, days, created_at) values (t_id('Nia'), t_id('Nan'), h, '09:00', '{1,2,3,4,5}', t - interval '3 days');
  perform t_eq('no-show: waits the extra minutes', check_no_shows(t + interval '9 minutes'), 0);
  perform t_eq('no-show: tells you', check_no_shows(t + interval '10 minutes'), 1);
  perform t_eq('no-show: says where and when', (select body from notifications where kind = 'no_show'), 'Nan hasn''t arrived at Work. Expected by 09:00');
  perform t_eq('no-show: only once', check_no_shows(t + interval '11 minutes'), 0);
  insert into member_place_state (user_id, place_id, inside, changed_at) values (t_id('Nan'), h, true, t + interval '1 day') on conflict (user_id, place_id) do update set inside = true;
  perform t_eq('no-show: quiet when they are there', check_no_shows(t + interval '1 day 10 minutes'), 0);
  update member_place_state set inside = false where user_id = t_id('Nan');
  insert into place_events (place_id, circle_id, user_id, event_type, occurred_at, status) values (h, c.id, t_id('Nan'), 'arrive', t + interval '1 day 23 hours 50 minutes', 'sent');
  perform t_eq('no-show: quiet when they came and went', check_no_shows(t + interval '2 days 10 minutes'), 0);
  perform t_eq('no-show: nothing at the weekend', check_no_shows(t + interval '3 days 10 minutes'), 0);
  perform t_eq('no-show: nothing stale after an outage', check_no_shows(t + interval '5 days 3 hours'), 0);
  delete from notifications;
  perform t_eq('no-show: next day still works', check_no_shows(t + interval '6 days 10 minutes'), 1);
  perform t_eq('no-show: honest when the phone went quiet', (select body from notifications where kind = 'no_show'), 'Nan may not have arrived at Work. Their phone hasn''t updated since 06 Jan 09:08');
  delete from no_show_alerts;
  insert into no_show_alerts (owner_id, subject_id, place_id, at_time, on_date, created_at) values (t_id('Nia'), t_id('Nan'), h, '23:55', '2027-01-06', t);
  perform t_eq('no-show: one-off just before midnight', check_no_shows('2027-01-07 00:05+00'), 1);
  perform t_eq('no-show: one-off switches itself off', (select enabled from no_show_alerts), false);

  -- inactivity: 6 hours, 08:00-22:00
  delete from notifications; delete from member_activity;
  insert into inactivity_alerts (owner_id, subject_id, hours, created_at) values (t_id('Nia'), t_id('Nan'), 6, t - interval '3 days');
  perform t_eq('inactivity: nothing for a phone we know nothing about', check_inactivity(t), 0);
  insert into member_activity values (t_id('Nan'), '2027-01-05 22:30+00');
  perform t_eq('inactivity: a night''s sleep is not inactivity', check_inactivity('2027-01-06 08:05+00'), 0);
  perform t_eq('inactivity: six hours into the day', check_inactivity('2027-01-06 14:00+00'), 1);
  perform t_eq('inactivity: says since when', (select body from notifications where kind = 'inactive'), 'Nan hasn''t moved or used their phone since 05 Jan 22:30');
  perform t_eq('inactivity: once per quiet spell', check_inactivity('2027-01-06 15:00+00'), 0);
  update member_activity set active_at = '2027-01-06 15:10+00';
  perform t_eq('inactivity: starts again after activity', check_inactivity('2027-01-06 21:10+00'), 1);
  perform t_eq('inactivity: never at night', check_inactivity('2027-01-06 23:00+00'), 0);
  delete from inactivity_alerts;
end $$;

-- people can only manage their own alerts, for their own family
set role authenticated;
select t_as(t_id('Nia'));
do $$ begin
  begin
    insert into inactivity_alerts (subject_id) values (t_id('Nob')); raise exception 'FAIL';
  exception when insufficient_privilege then perform t_eq('alerts: not for strangers', true, true); end;
  insert into inactivity_alerts (subject_id) values (t_id('Nan'));
  begin
    perform count(*) from device_keys; perform t_eq('keys are not readable', (select count(*)::int from device_keys), 0);
  exception when insufficient_privilege then perform t_eq('keys are not readable', 0, 0); end;
  perform t_eq('activity times are not readable', (select count(*)::int from member_activity), 0);
end $$;
select t_as(t_id('Nan'));
select t_eq('alerts: others can''t see them', (select count(*)::int from inactivity_alerts), 0);
reset role;
select t_clear();

-- ---------------------------------------------------------------- 10b. photos and events
create function t_family() returns uuid language sql security definer as $$ select circle_id from circle_members where user_id = t_id('Dad') limit 1 $$;
reset role;
select t_clear();
do $$
declare c uuid; ev uuid; r events; jpg text := '/9j/' || repeat('A', 400);
begin
  select circle_id into c from circle_members where user_id = t_id('Dad') order by joined_at limit 1;
  perform t_as(t_id('Dad'));
  perform set_profile_photo(jpg);
  perform t_eq('photo: stored', (select data from profile_photos where user_id = t_id('Dad')), jpg);
  perform t_eq('photo: phones are told', (select photo_at is not null from profiles where id = t_id('Dad')), true);
  begin perform set_profile_photo(repeat('A', 400)); raise exception 'FAIL';
  exception when check_violation then perform t_eq('photo: only pictures', true, true); end;

  insert into events (circle_id, title, emoji, starts_at, tz, place_name, remind_min, created_by)
    values (c, 'Pizza night', '🍕', now() + interval '3 hours', 'Europe/London', 'Home', 60, t_id('Dad')) returning id into ev;
  perform t_eq('event: everyone else told once', (select count(*) from notifications where kind = 'event')::int, (select count(*)::int - 1 from circle_members where circle_id = c));
  perform t_eq('event: not the person adding it', (select count(*)::int from notifications where kind = 'event' and user_id = t_id('Dad')), 0);
  perform t_eq('event: whoever adds it is going', (select status from event_replies where event_id = ev), 'yes');
  update events set notes = 'Bring drinks' where id = ev;
  perform t_eq('event: small edits are quiet', (select count(distinct title)::int from notifications where kind = 'event'), 1);
  update events set starts_at = now() + interval '2 hours' where id = ev;
  perform t_eq('event: a new time is announced', (select count(*)::int from notifications where title = 'Event changed') > 0, true);

  delete from notifications;
  insert into event_replies (event_id, user_id, status) select ev, user_id, 'no' from circle_members where circle_id = c and user_id <> t_id('Dad') limit 1;
  perform t_eq('reminder: not early', run_events(now() + interval '50 minutes'), 0);
  perform t_eq('reminder: on time', run_events(now() + interval '61 minutes'), 1);
  perform t_eq('reminder: once', run_events(now() + interval '62 minutes'), 0);
  perform t_eq('reminder: not to people who can''t come', (select count(*)::int from notifications where kind = 'event'), (select count(*)::int - 1 from circle_members where circle_id = c));

  delete from notifications;
  delete from events where id = ev;
  perform t_eq('event: cancelling is announced', (select count(*)::int from notifications where title = 'Event cancelled') > 0, true);

  -- repeating: same wall-clock time across the clocks going forward, and the 31st stays the 31st
  insert into events (circle_id, title, starts_at, tz, repeats, created_by) values (c, 'Football', '2027-03-25 18:00+00', 'Europe/London', 'weekly', t_id('Dad')) returning id into ev;
  perform set_config('request.jwt.claim.sub', '', true);
  perform run_events('2027-03-25 20:00+00');
  perform t_eq('repeat: stays while it is on', (select starts_at from events where id = ev), '2027-03-25 18:00+00'::timestamptz);
  perform run_events('2027-03-26 00:00+00');
  perform t_eq('repeat: still 18:00 after the clocks change', (select starts_at from events where id = ev), '2027-04-01 17:00+00'::timestamptz);
  perform t_eq('repeat: everyone answers again', (select count(*)::int from event_replies where event_id = ev), 0);
  perform t_as(t_id('Dad'));
  update events set starts_at = '2027-01-31 10:00+00', repeats = 'monthly' where id = ev;
  perform set_config('request.jwt.claim.sub', '', true);
  perform run_events('2027-02-01 10:00+00');
  perform t_eq('repeat: 31st becomes 28 Feb', (select starts_at from events where id = ev), '2027-02-28 10:00+00'::timestamptz);
  perform run_events('2027-03-01 10:00+00');
  perform t_eq('repeat: and 31 March again', (select (starts_at at time zone 'Europe/London')::date from events where id = ev), '2027-03-31'::date);
  perform t_eq('repeat: a long gap lands in the future', (select run_events('2029-08-15 10:00+00')), 0);
  perform t_eq('repeat: next one', (select (starts_at at time zone 'Europe/London')::date from events where id = ev), '2029-08-31'::date);
  perform t_as(t_id('Dad'));
end $$;
set role authenticated;
select t_as(t_id('Nob'));
do $$ begin
  perform t_eq('photo: strangers can''t see it', (select count(*)::int from profile_photos), 0);
  perform t_eq('event: strangers can''t see it', (select count(*)::int from events), 0);
  begin
    insert into events (circle_id, title, starts_at) values (t_family(), 'Hi', now()); raise exception 'FAIL';
  exception when insufficient_privilege then perform t_eq('event: strangers can''t add', true, true); end;
end $$;
select t_as(t_id('Dad'));
select t_eq('photo: family can see it', (select count(*)::int from profile_photos), 1);
do $$ begin
  update events set series_start = now(); raise exception 'FAIL';
exception when insufficient_privilege then perform t_eq('event: server columns are locked', true, true); end $$;
reset role;
delete from events;
select t_clear();

-- ---------------------------------------------------------------- 11. leave / delete account
select t_as(t_id('Ben'));
select delete_account();
select t_eq('Ben removed from circle', (select count(*)::int from circle_members cm join circles c on c.id = cm.circle_id
  where c.name = 'The Smiths'), 4);
select t_as(t_id('Stranger'));
select leave_circle((select circle_id from circle_members where user_id = t_id('Stranger')));
select t_eq('empty circle deleted', (select count(*)::int from circles where name = 'Other family'), 0);

reset role;
select t_eq('reports stored with sender', (select count(*)::int from feedback where user_id = t_id('Dad')), 10);
select t_eq('maintenance report kept without sender', (select count(*)::int from feedback where user_id is null), 1);

\echo ALL SCENARIOS PASSED

-- ---------------------------------------------------------------- 13. sharing a car, getting out, trains
select t_clear();
select t_user('Kim'); select t_user('Lee'); select t_user('Max'); select t_user('Noa');
insert into circles (id, name, invite_code, created_by) values ('00000000-0000-0000-0000-0000000000c1', 'Riders', '919191', t_id('Kim'));
insert into circle_members (circle_id, user_id) select '00000000-0000-0000-0000-0000000000c1', t_id(n) from unnest(array['Kim','Lee','Max','Noa']) n
on conflict do nothing;
update profiles set notify_drives = true where display_name in ('Kim', 'Lee', 'Max', 'Noa');

-- one phone's position at a moment: heading north from 50.0 at 14 m/s (metres / 111195), on its own offset
create function t_at(p_user text, p_m double precision, p_ago double precision, p_spd double precision default 14, p_lng double precision default 0.5)
returns void language sql as $$ select t_report(p_user, array[[50.0 + p_m / 111195.0, p_lng, p_spd, p_ago]]) $$;
create function t_veh(p_user text) returns text language sql as $$
  select coalesce(vehicle, '-') from member_locations where user_id = t_id(p_user) $$;
create function t_with(a text, b text) returns boolean language sql as $$ select riding_together(t_id(a), t_id(b)) $$;

select t_at('Kim', 0, 1300, 0); select t_at('Lee', 5, 1298, 0); select t_at('Max', 0, 1300, 0); select t_at('Noa', -4000, 1299, 0);
-- Kim drives with Lee inside; the phones report at different moments. Max drives the same road the other way.
do $$ declare i int; begin
  for i in 1..30 loop
    perform t_at('Kim', i * 140, 1200 - i * 10);
    perform t_at('Lee', i * 140 + 84, 1194 - i * 10);
    perform t_at('Max', 8000 - i * 140, 1192 - i * 10);
  end loop;
end $$;
select t_eq('both are in a car', t_veh('Kim') || t_veh('Lee'), 'carcar');
select t_eq('and it is the same car', t_with('Kim', 'Lee') and t_with('Lee', 'Kim'), true);
select t_eq('passing the other way is not the same car', t_with('Kim', 'Max') or t_with('Lee', 'Max'), false);
select t_flush_drives();
select t_eq('one alert for the car', t_notes('Noa', 'drive'), array['Kim & Lee started driving together', 'Max started driving']);
select t_eq('no alert to the people in it', t_notes('Lee', 'drive') || t_notes('Kim', 'drive'), array['Max started driving', 'Max started driving']);

-- a red light: still together
do $$ declare i int; begin
  for i in 1..6 loop perform t_at('Kim', 4200, 890 - i * 10, 0); perform t_at('Lee', 4204, 886 - i * 10, 0); end loop;
end $$;
select t_eq('a red light changes nothing', t_with('Kim', 'Lee') and t_veh('Lee') = 'car', true);
-- Lee gets out, Kim drives on
do $$ declare i int; begin
  for i in 1..4 loop perform t_at('Kim', 4200 + i * 140, 830 - i * 10); perform t_at('Lee', 4206 + i, 826 - i * 10, 0.4); end loop;
end $$;
select t_eq('no longer together', t_with('Kim', 'Lee'), false);
select t_eq('Kim is still in the car, Lee is not', t_veh('Kim') || ',' || t_veh('Lee'), 'car,-');
-- Kim picks Lee up again
do $$ declare i int; begin
  for i in 1..12 loop perform t_at('Kim', 5000 + i * 140, 700 - i * 10); perform t_at('Lee', 5080 + i * 140, 694 - i * 10); end loop;
end $$;
select t_eq('picked up again', t_with('Kim', 'Lee'), true);
-- Lee stays in the car while Kim, parked, walks into a shop
do $$ declare i int; begin
  for i in 1..9 loop perform t_at('Kim', 6680 + i * 14, 580 - i * 10, 1.4); perform t_at('Lee', 6690, 576 - i * 10, 0); end loop;
end $$;
select t_eq('the one who walks off leaves the car', t_veh('Kim') || ',' || t_veh('Lee') || ',' || t_with('Kim', 'Lee'), '-,car,false');
-- parked for good
do $$ declare i int; begin for i in 1..12 loop perform t_at('Lee', 6690, 480 - i * 20, 0); end loop; end $$;
select t_eq('parked: not in a car', t_veh('Lee'), '-');

select t_user('Pia'); select t_user('Quin'); select t_user('Ria');
insert into circle_members (circle_id, user_id) select '00000000-0000-0000-0000-0000000000c1', t_id(n) from unnest(array['Pia','Quin','Ria']) n on conflict do nothing;
-- two cars that part at a junction
select t_at('Pia', 0, 900, 0, 0.7); select t_at('Quin', 5, 899, 0, 0.7);
do $$ declare i int; begin
  for i in 1..15 loop perform t_at('Pia', i * 140, 800 - i * 10, 14, 0.7); perform t_at('Quin', i * 140 + 40, 797 - i * 10, 14, 0.7); end loop;
end $$;
select t_eq('side by side', t_with('Pia', 'Quin'), true);
do $$ declare i int; begin
  for i in 1..4 loop perform t_at('Pia', 2100 + i * 140, 650 - i * 10, 14, 0.7); perform t_at('Quin', 2140, 647 - i * 10, 14, 0.7 + i * 0.00196); end loop;
end $$;
select t_eq('went separate ways: two cars', t_with('Pia', 'Quin')::text || t_veh('Pia') || t_veh('Quin'), 'falsecarcar');

-- a train: the check goes out with nothing but an id, and the answer flips the vehicle
delete from net.sent; delete from rail_checks;
select t_at('Ria', -9000, 330, 0, 0.9);
do $$ declare i int; begin for i in 1..20 loop perform t_at('Ria', -9000 + i * 350, 260 - i * 10, 35, 0.9); end loop; end $$;
select rail_sweep();
select t_eq('railway check asked', (select count(*)::int from net.sent s join rail_checks c on s.body = jsonb_build_object('id', c.id)
  join trips t on t.id = c.trip_id where t.user_id = t_id('Ria')), 1);
select rail_verdict(c.id, 'train') from rail_checks c join trips t on t.id = c.trip_id where t.user_id = t_id('Ria');
select t_eq('on a train', t_veh('Ria'), 'train');
select t_at('Ria', -1900, 50, 35, 0.9);
select t_eq('still a train on the next fix', t_veh('Ria'), 'train');
select t_eq('the journey is a train journey', (select rail and mode = 'drive' from trips where user_id = t_id('Ria') order by started_at desc limit 1), true);
select t_clear();
select notify_drive_start(t_id('Ria'));
select t_flush_drives();
select t_eq('says train', t_notes('Kim', 'drive'), array['Ria is on a train']);
select t_as(t_id('Kim'));
set role authenticated;
do $$ begin perform rail_take(gen_random_uuid()); raise exception 'FAIL app users can call rail_take'; exception when insufficient_privilege then raise notice 'ok  rail functions are server-only'; end $$;
reset role;

-- ---------------------------------------------------------------- 14. walking + biking + driving in one outing
select t_clear();
-- a journey given as (mode speed, seconds), reported every 10 s with GPS wobble; returns what the family saw live
create function t_trip(p_user text, p_ago double precision, p_v double precision[], p_s int[], p_wobble double precision default 6)
returns text[] language plpgsql as $$
declare m double precision := 0; el int := 0; i int; k int; sp double precision; seen text[] := '{}'; a text;
begin
  perform t_user(p_user);
  insert into circle_members (circle_id, user_id) values ('00000000-0000-0000-0000-0000000000c1', t_id(p_user));
  perform setseed(0.42);
  perform t_report(p_user, array[[51.0, 1.0, 0, p_ago + 60]]);
  for i in 1..cardinality(p_v) loop
    for k in 1..p_s[i] / 10 loop
      el := el + 10;
      -- wheels speed up and slow down; feet are steady
      sp := case when p_v[i] > 8 then p_v[i] * (0.65 + 0.6 * abs(sin(el / 23.0))) when p_v[i] > 3 then p_v[i] * (0.85 + 0.3 * random()) else p_v[i] * (0.9 + 0.2 * random()) end;
      m := m + sp * 10;
      perform t_report(p_user, array[[51.0 + (m + (random() - 0.5) * 2 * p_wobble) / 111195.0, 1.0 + (random() - 0.5) * 2 * p_wobble / 70000.0,
        case when p_wobble > 10 and k % 9 = 0 then 9 else sp end, p_ago - el]]);
      select activity into a from member_locations where user_id = t_id(p_user);
      if cardinality(seen) = 0 or seen[cardinality(seen)] <> a then seen := seen || a; end if;
    end loop;
  end loop;
  perform t_report(p_user, array[[51.0 + m / 111195.0, 1.0, 0, p_ago - el - 20], [51.0 + m / 111195.0, 1.0, 0, p_ago - el - 280]]);
  return seen;
end $$;
create function t_modes(p_user text) returns text language sql as $$
  select string_agg(mode, ' > ' order by started_at) from trips where user_id = t_id(p_user) and status = 'done' $$;

select t_eq('walk then bike, live', t_trip('Wb', 3000, array[1.4, 4.8], array[400, 600]), array['still', 'walking', 'cycling']);
select t_eq('walk then bike, saved', t_modes('Wb'), 'walk > cycle');
select t_eq('walk, drive, walk, live', t_trip('Wdw', 1500, array[1.4, 11, 1.3], array[300, 600, 300]), array['still', 'walking', 'driving', 'walking']);
select t_eq('walk, drive, walk, saved', t_modes('Wdw'), 'walk > drive > walk');
select t_eq('bike, lock it up, drive', (t_trip('Bd', 3600, array[4.8, 0, 11], array[600, 90, 600]))[2:3], array['cycling', 'driving']);
select t_eq('bike then car, saved', t_modes('Bd'), 'cycle > drive');
select t_eq('drive then bike, saved', (select t_modes('Db') from t_trip('Db', 3600, array[11, 0, 4.8], array[600, 90, 600])), 'drive > cycle');
select t_eq('a town drive with red lights is one drive', (select t_modes('Town') from t_trip('Town', 3000, array[9.5, 0, 9, 0, 10], array[150, 60, 120, 50, 200])), 'drive');
select t_eq('a bike ride with red lights is one ride', (select t_modes('Bike') from t_trip('Bike', 3000, array[5, 0, 4.6, 0, 5.2], array[200, 60, 180, 50, 200])), 'cycle');
select t_eq('a walk with jumpy speed readings is a walk', (select t_modes('Jump') from t_trip('Jump', 3000, array[1.3], array[900], 14)), 'walk');
select t_eq('a run is a run', (select t_modes('Runs') from t_trip('Runs', 3000, array[2.9], array[700])), 'run');
select t_eq('a car park crawl does not cut the drive', (select t_modes('Crawl') from t_trip('Crawl', 3000, array[11, 1.5, 11], array[300, 60, 300])), 'drive');
select t_eq('no gaps between the legs', (select count(*)::int from trips a where a.user_id = t_id('Wdw') and a.mode <> 'walk'
  and (not exists (select 1 from trips b where b.user_id = a.user_id and b.ended_at = a.started_at) or not exists (select 1 from trips b where b.user_id = a.user_id and b.started_at = a.ended_at))), 0);
select t_flush_drives();
select t_eq('the drive after a walk is announced', 'Wdw started driving' = any(t_notes('Kim', 'drive')), true);
select t_eq('a bike ride never is', 'Bike started driving' = any(t_notes('Kim', 'drive')) or 'Wb started driving' = any(t_notes('Kim', 'drive')), false);

-- a long trip stays quick to process (one fix a second for half an hour)
insert into location_history (user_id, lat, lng, accuracy, speed, recorded_at)
select t_id('Runs'), 52 + i * 10 / 111195.0, 1, 8, 10, now() - interval '1 day' + make_interval(secs => i) from generate_series(1, 1800) i;
do $$ declare a timestamptz := clock_timestamp(); begin
  perform * from journey_legs(t_id('Runs'), now() - interval '1 day', now() - interval '23 hours');
  raise notice 'ok  30 minutes at 1 Hz takes % ms', round(extract(epoch from clock_timestamp() - a) * 1000);
  if clock_timestamp() - a > interval '400 milliseconds' then raise exception 'FAIL journey_legs is slow'; end if;
end $$;
