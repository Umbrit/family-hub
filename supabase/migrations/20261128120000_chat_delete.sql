-- =============================================================================
-- Family Hub — delete messages / clear chat
--   * anyone can delete their own messages (removed for everyone)
--   * circle admins can delete any message
--   * "clear for me": hides everything before now, only on your account
--   * "clear for everyone": admins only, removes the whole chat
-- =============================================================================

alter table public.circle_members add column if not exists chat_cleared_at timestamptz;

drop policy if exists "delete own messages" on public.messages;
create policy "delete own messages" on public.messages for delete
  using (user_id = auth.uid() or is_circle_admin(circle_id));

create or replace function public.clear_chat(p_circle uuid, p_everyone boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;
  if not is_circle_member(p_circle) then raise exception 'not a member'; end if;
  if p_everyone then
    if not is_circle_admin(p_circle) then
      raise exception 'Only circle admins can clear the chat for everyone';
    end if;
    delete from messages where circle_id = p_circle;
    insert into messages (circle_id, user_id, kind, body)
    values (p_circle, auth.uid(), 'system', join_names(array[auth.uid()]) || ' cleared the chat');
  else
    update circle_members set chat_cleared_at = now() where circle_id = p_circle and user_id = auth.uid();
  end if;
end $$;
