import { createClient } from "npm:@supabase/supabase-js@2";

const BATCH_SIZE = 100;
const IMAGE_BUCKET = "chat-images";
const RETENTION_MS = 40 * 1000;

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  const expectedSecret = Deno.env.get("CLEANUP_SECRET");
  const receivedSecret = request.headers.get("x-cleanup-secret");
  if (!expectedSecret || receivedSecret !== expectedSecret) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Missing Supabase service environment variables");
    return jsonResponse({ error: "Server configuration error" }, 500);
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const cutoff = new Date(Date.now() - RETENTION_MS).toISOString();

  const { data: expiredMessages, error: lookupError } = await supabase
    .from("messages")
    .select("id, image_path")
    .not("read_at", "is", null)
    .lt("read_at", cutoff)
    .order("read_at", { ascending: true })
    .limit(BATCH_SIZE);

  if (lookupError) {
    console.error("Could not look up expired messages", lookupError);
    return jsonResponse({ error: "Could not look up expired messages" }, 500);
  }

  if (!expiredMessages?.length) {
    return jsonResponse({ deleted: 0 });
  }

  const imagePaths = [
    ...new Set(
      expiredMessages
        .map((message) => message.image_path)
        .filter((path): path is string => Boolean(path)),
    ),
  ];

  if (imagePaths.length > 0) {
    const { error: storageError } = await supabase.storage
      .from(IMAGE_BUCKET)
      .remove(imagePaths);

    if (storageError) {
      console.error("Could not delete expired message images", storageError);
      return jsonResponse(
        { error: "Could not delete expired message images" },
        500,
      );
    }
  }

  const messageIds = expiredMessages.map((message) => message.id);
  const { error: deleteError } = await supabase
    .from("messages")
    .delete()
    .in("id", messageIds)
    .lt("read_at", cutoff);

  if (deleteError) {
    console.error("Could not delete expired messages", deleteError);
    return jsonResponse({ error: "Could not delete expired messages" }, 500);
  }

  return jsonResponse({ deleted: messageIds.length });
});
