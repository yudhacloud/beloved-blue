# Automatic deletion of read messages

Read messages are removed from the chat after 40 seconds. The browser hides
expired messages at the 40-second mark; a scheduled Edge Function permanently
deletes their database rows and any attached files from the `chat-images`
bucket. The server job runs once a minute, so permanent deletion happens on its
next run after the retention period.

## Setup

1. Run `migrations/20261227000000_add_message_read_receipts.sql` in the
   Supabase SQL Editor. It is safe to run again.
2. Run `migrations/20261227000100_infer_read_at_on_reply.sql`. This enables the
   database fallback that marks earlier messages from the other participant as
   read when a reply is sent. Its timestamp is the reply's `created_at`; it
   applies to new replies and does not backfill existing messages.
3. Generate a long random secret, then add it as `CLEANUP_SECRET` under
   **Project Settings → Edge Functions → Secrets**. Keep it private.
4. Deploy the function from the repository root:

   ```sh
   supabase functions deploy cleanup-read-messages --no-verify-jwt
   ```

   The function also needs the `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`
   Edge Function secrets. Supabase provides these automatically to deployed
   functions; if they are not present in the project, add them as secrets.
5. In **Edge Functions → cleanup-read-messages → Schedules**, create a schedule
   using `* * * * *` (every minute), method `POST`, and request header
   `x-cleanup-secret` with the same `CLEANUP_SECRET` value.
6. Confirm the schedule's first invocation succeeds in the function logs.

The browser's countdown only controls what is displayed. The Edge Function and
its schedule are required to permanently remove messages while users are
offline.
