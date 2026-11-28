-- =============================================================================
-- Family Hub — "Report a bug" / "Feedback & ideas" from Settings
--   The app also opens the email app addressed to the developer; this table
--   keeps a copy so nothing is lost when a phone has no email app set up.
--   People can send, nobody can read through the app (view in the dashboard).
-- =============================================================================

create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  user_id uuid default auth.uid() references auth.users (id) on delete set null,
  kind text not null check (kind in ('bug', 'idea')),
  message text not null check (char_length(message) between 1 and 4000),
  app_version text check (char_length(app_version) <= 200),
  device text check (char_length(device) <= 200),
  created_at timestamptz not null default now()
);

alter table public.feedback enable row level security;

drop policy if exists "send feedback" on public.feedback;
create policy "send feedback" on public.feedback for insert to authenticated
  with check (user_id = auth.uid());
