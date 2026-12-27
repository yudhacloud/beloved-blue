alter table public.messages
  add column if not exists read_at timestamptz;

create index if not exists messages_conversation_read_at_idx
  on public.messages (conversation_id, read_at);

create index if not exists messages_read_at_idx
  on public.messages (read_at)
  where read_at is not null;

drop policy if exists "messages_mark_read" on public.messages;

create policy "messages_mark_read"
  on public.messages
  for update
  to authenticated
  using (sender_id <> auth.uid())
  with check (sender_id <> auth.uid());

grant update (read_at) on public.messages to authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    alter publication supabase_realtime add table public.messages;
  end if;
end;
$$;
