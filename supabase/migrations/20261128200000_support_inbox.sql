-- =============================================================================
-- Family Hub — support inbox for "Report a bug" / "Feedback & ideas"
--   * a report is an in-app message; the developer gets an email for each new
--     report (and each follow-up) with a private link to reply
--   * the reply page (site/reply) can answer and set a status: looking into
--     it / fixed / need more info / closed. The reporter gets a notification
--     and sees the whole conversation under Settings → Your reports.
--   * emails go through FormSubmit (free, no account). The very first one
--     asks the inbox owner to click "Activate Form" once.
-- =============================================================================

-- where reports are emailed (change here and re-run to use another address)
create or replace function public.support_inbox() returns text
language sql immutable as $$ select 'robloxamrit@gmail.com' $$;

alter table public.feedback add column if not exists status text not null default 'open';
alter table public.feedback drop constraint if exists feedback_status_check;
alter table public.feedback add constraint feedback_status_check
  check (status in ('open', 'looking', 'fixed', 'need_info', 'closed'));
alter table public.feedback add column if not exists updated_at timestamptz not null default now();

-- the reply link's secret: never readable by the app, only checked by the functions below
create table if not exists public.feedback_tokens (
  feedback_id bigint primary key references public.feedback (id) on delete cascade,
  token uuid not null default gen_random_uuid()
);
alter table public.feedback_tokens enable row level security;
revoke all on public.feedback_tokens from anon, authenticated;

create table if not exists public.feedback_messages (
  id bigint generated always as identity primary key,
  feedback_id bigint not null references public.feedback (id) on delete cascade,
  from_team boolean not null default false,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists feedback_messages_thread on public.feedback_messages (feedback_id, created_at);
alter table public.feedback_messages enable row level security;

-- people see their own reports and the replies, and can add details
drop policy if exists "read own feedback" on public.feedback;
create policy "read own feedback" on public.feedback for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "read own support thread" on public.feedback_messages;
create policy "read own support thread" on public.feedback_messages for select to authenticated
  using (exists (select 1 from public.feedback f where f.id = feedback_id and f.user_id = auth.uid()));
drop policy if exists "add to own support thread" on public.feedback_messages;
create policy "add to own support thread" on public.feedback_messages for insert to authenticated
  with check (not from_team and exists (select 1 from public.feedback f where f.id = feedback_id and f.user_id = auth.uid()));

-- ---------------------------------------------------------------- email to the developer
create or replace function public.email_support(p_feedback bigint, p_text text, p_followup boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  f feedback;
  who text;
  tok uuid;
  what text;
begin
  -- maintenance / tests can add a report without emailing (set fh.no_email = on)
  if current_setting('fh.no_email', true) = 'on' then return; end if;
  select * into f from feedback where id = p_feedback;
  if not found then return; end if;
  select token into tok from feedback_tokens where feedback_id = f.id;
  select display_name into who from profiles where id = f.user_id;
  who := coalesce(who, 'Someone');
  what := case when f.kind = 'bug' then 'bug report' else 'idea' end;
  begin
    perform net.http_post(
      url := 'https://formsubmit.co/ajax/' || support_inbox(),
      body := jsonb_strip_nulls(jsonb_build_object(
        '_subject', case when p_followup then who || ' added details to their ' || what
                         else initcap(what) || ' from ' || who end || ' · Family Hub',
        '_template', 'table',
        'From', who,
        'Type', case when f.kind = 'bug' then 'Bug report' else 'Feedback / idea' end,
        'Message', p_text,
        'Original report', case when p_followup then left(f.message, 500) end,
        'App', f.app_version,
        'Phone', f.device,
        'Reply or mark as fixed', 'https://umbrit.github.io/family-hub/reply/?id=' || f.id || '&t=' || tok)),
      headers := jsonb_build_object(
        'Content-Type', 'application/json', 'Accept', 'application/json',
        'Referer', 'https://umbrit.github.io/family-hub/', 'Origin', 'https://umbrit.github.io'));
  exception when others then
    raise warning 'support email failed: %', sqlerrm;
  end;
end $$;

-- ---------------------------------------------------------------- new report / follow-up
create or replace function public.feedback_limits() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'feedback' then
    if (select count(*) from feedback where user_id = auth.uid() and created_at > now() - interval '1 day') >= 10 then
      raise exception 'You’ve sent a lot of reports today. Please try again tomorrow.';
    end if;
  elsif not new.from_team then
    if (select count(*) from feedback_messages m join feedback f on f.id = m.feedback_id
        where f.user_id = auth.uid() and not m.from_team and m.created_at > now() - interval '1 day') >= 30 then
      raise exception 'You’ve sent a lot of messages today. Please try again tomorrow.';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists feedback_limit on public.feedback;
create trigger feedback_limit before insert on public.feedback
for each row execute function public.feedback_limits();
drop trigger if exists feedback_message_limit on public.feedback_messages;
create trigger feedback_message_limit before insert on public.feedback_messages
for each row execute function public.feedback_limits();

create or replace function public.feedback_created() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into feedback_tokens (feedback_id) values (new.id) on conflict do nothing;
  perform email_support(new.id, new.message, false);
  return new;
end $$;

drop trigger if exists feedback_created on public.feedback;
create trigger feedback_created after insert on public.feedback
for each row execute function public.feedback_created();

create or replace function public.feedback_message_added() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not new.from_team then
    -- anything new from the reporter puts it back in the "open" pile (unless already being looked at)
    update feedback set updated_at = now(), status = case when status = 'looking' then status else 'open' end
    where id = new.feedback_id;
    perform email_support(new.feedback_id, new.body, true);
  end if;
  return new;
end $$;

drop trigger if exists feedback_message_added on public.feedback_messages;
create trigger feedback_message_added after insert on public.feedback_messages
for each row execute function public.feedback_message_added();

-- ---------------------------------------------------------------- reply page (no login: the link's secret)
create or replace function public.support_thread(p_id bigint, p_token uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  f feedback;
begin
  if not exists (select 1 from feedback_tokens where feedback_id = p_id and token = p_token) then
    raise exception 'This link isn’t valid any more.' using errcode = '28000';
  end if;
  select * into f from feedback where id = p_id;
  return jsonb_build_object(
    'id', f.id, 'kind', f.kind, 'message', f.message, 'status', f.status,
    'created_at', f.created_at, 'app_version', f.app_version, 'device', f.device,
    'from', coalesce((select display_name from profiles where id = f.user_id), 'Someone'),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('from_team', m.from_team, 'body', m.body, 'created_at', m.created_at)
                                           order by m.created_at)
                          from feedback_messages m where m.feedback_id = f.id), '[]'::jsonb));
end $$;

create or replace function public.support_reply(p_id bigint, p_token uuid, p_body text default null, p_status text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  f feedback;
  msg text := nullif(btrim(coalesce(p_body, '')), '');
  st text := nullif(p_status, '');
  what text;
  title text;
begin
  if not exists (select 1 from feedback_tokens where feedback_id = p_id and token = p_token) then
    raise exception 'This link isn’t valid any more.' using errcode = '28000';
  end if;
  if st is not null and st not in ('open', 'looking', 'fixed', 'need_info', 'closed') then
    raise exception 'Unknown status %', st;
  end if;
  if msg is null and st is null then raise exception 'Write a reply or choose a status.'; end if;
  if char_length(msg) > 4000 then raise exception 'That reply is too long.'; end if;

  select * into f from feedback where id = p_id;
  if msg is not null then
    insert into feedback_messages (feedback_id, from_team, body) values (p_id, true, msg);
  end if;
  update feedback set status = coalesce(st, status), updated_at = now() where id = p_id;

  what := case when f.kind = 'bug' then 'bug report' else 'idea' end;
  title := case st
    when 'fixed' then case when f.kind = 'bug' then 'Your bug report is fixed ✅' else 'Your idea is done ✅' end
    when 'looking' then 'We’re looking into your ' || what
    when 'need_info' then 'Can you tell us a bit more?'
    when 'closed' then 'Your ' || what || ' was closed'
    else 'Reply to your ' || what end;
  if f.user_id is not null then
    perform notify_users(array[f.user_id], null, 'support', title,
      coalesce(msg, case st
        when 'fixed' then 'It’s sorted in the latest update. Thanks for letting us know!'
        when 'looking' then 'Thanks for telling us. We’re on it.'
        when 'need_info' then 'Open your report to add more details.'
        else 'Thanks for the feedback.' end),
      jsonb_build_object('feedback_id', f.id));
  end if;
  return jsonb_build_object('status', coalesce(st, f.status));
end $$;

revoke execute on function public.email_support(bigint, text, boolean) from public, anon, authenticated;
revoke execute on function public.feedback_limits() from public, anon, authenticated;
revoke execute on function public.feedback_created() from public, anon, authenticated;
revoke execute on function public.feedback_message_added() from public, anon, authenticated;
grant execute on function public.support_thread(bigint, uuid) to anon, authenticated;
grant execute on function public.support_reply(bigint, uuid, text, text) to anon, authenticated;

-- replies show up live in the app
do $$ begin
  alter publication supabase_realtime add table public.feedback_messages;
exception when duplicate_object then null;
end $$;
