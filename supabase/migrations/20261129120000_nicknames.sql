-- =============================================================================
-- Family Hub — nicknames: each person can rename the people in their circles
-- just for themselves ("Mum", "Grandad"). Nobody else sees it.
-- =============================================================================
create table if not exists public.member_nicknames (
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subject_id uuid not null references auth.users (id) on delete cascade,
  nickname text not null check (char_length(btrim(nickname)) between 1 and 40),
  primary key (owner_id, subject_id)
);
alter table public.member_nicknames enable row level security;

drop policy if exists "own nicknames" on public.member_nicknames;
create policy "own nicknames" on public.member_nicknames for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid()
    and exists (select 1 from circle_members a join circle_members b on a.circle_id = b.circle_id
                where a.user_id = auth.uid() and b.user_id = subject_id));
