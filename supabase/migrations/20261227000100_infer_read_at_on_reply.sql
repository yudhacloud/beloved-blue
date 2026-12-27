create or replace function public.mark_previous_messages_read_on_reply()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.messages as previous_message
  set read_at = new.created_at
  where previous_message.conversation_id = new.conversation_id
    and previous_message.sender_id <> new.sender_id
    and previous_message.read_at is null
    and previous_message.created_at < new.created_at;

  return new;
end;
$$;

drop trigger if exists messages_mark_previous_read_on_insert
  on public.messages;

create trigger messages_mark_previous_read_on_insert
  after insert on public.messages
  for each row
  execute function public.mark_previous_messages_read_on_reply();
