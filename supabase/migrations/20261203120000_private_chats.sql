-- =============================================================================
-- Family Hub — private chats
--   A message with to_user set is private: only the sender and that person can
--   see it (not other circle members, not admins). Everything else is the
--   circle's group chat as before.
-- =============================================================================
alter table public.messages add column if not exists to_user uuid references auth.users (id) on delete cascade;
create index if not exists messages_private on public.messages (circle_id, to_user, created_at desc) where to_user is not null;

drop policy if exists "members read chat" on public.messages;
create policy "members read chat" on public.messages for select
  using (is_circle_member(circle_id) and (to_user is null or to_user = auth.uid() or user_id = auth.uid()));

drop policy if exists "members post chat" on public.messages;
create policy "members post chat" on public.messages for insert
  with check (is_circle_member(circle_id) and user_id = auth.uid() and kind = 'text'
              and (to_user is null
                   or (to_user <> auth.uid()
                       and exists (select 1 from circle_members cm where cm.circle_id = messages.circle_id and cm.user_id = to_user))));

-- admins moderate the group chat only, never private chats
drop policy if exists "delete own messages" on public.messages;
create policy "delete own messages" on public.messages for delete
  using (user_id = auth.uid() or (to_user is null and is_circle_admin(circle_id)));

create or replace function public.on_message_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'text' then
    perform notify_users(
      array(select cm.user_id from circle_members cm join profiles p on p.id = cm.user_id
            where cm.circle_id = new.circle_id and cm.user_id <> new.user_id and p.notify_chat
              and (new.to_user is null or cm.user_id = new.to_user)),
      new.circle_id, 'chat',
      case when new.to_user is null then join_names(array[new.user_id]) else join_names(array[new.user_id]) || ' (private)' end,
      left(new.body, 180),
      jsonb_build_object('message_id', new.id, 'user_id', new.user_id, 'private', new.to_user is not null));
  end if;
  return new;
end $$;

-- clearing the group chat for everyone leaves people's private chats alone
create or replace function public.clear_chat(p_circle uuid, p_everyone boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not is_circle_member(p_circle) then raise exception 'not a member'; end if;
  if p_everyone then
    if not is_circle_admin(p_circle) then
      raise exception 'Only circle admins can clear the chat for everyone';
    end if;
    delete from messages where circle_id = p_circle and to_user is null;
    insert into messages (circle_id, user_id, kind, body)
    values (p_circle, auth.uid(), 'system', join_names(array[auth.uid()]) || ' cleared the chat');
  else
    update circle_members set chat_cleared_at = now() where circle_id = p_circle and user_id = auth.uid();
  end if;
end $$;
