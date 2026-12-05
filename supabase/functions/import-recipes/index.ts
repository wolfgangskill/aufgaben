// ============================================================
// Edge Function "import-recipes": EINMALIGE Hilfe für den Import des Rezeptbuchs aus Notion.
// Wird nach dem Import wieder gelöscht.
//
//   POST { resource: { name, description? },
//          note: { body, images: [ { name, type, b64 } ] } }
//   Die Ressource wird angelegt, falls es sie noch nicht gibt. Die Notiz gehört zur Ressource (ohne Area).
//   Gleicher Notiztext in derselben Ressource wird übersprungen (zweiter Lauf legt nichts doppelt an).
//
// Schutz wie bei "capture": Header "x-capture-token".
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

function serverKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const value = keys.default ?? Object.values(keys)[0];
    if (typeof value === "string" && value) return value;
  } catch { /* weiter mit dem alten Schlüssel */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serverKey(), { auth: { persistSession: false } });
const TOKEN = Deno.env.get("CAPTURE_TOKEN") ?? "";

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
}
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let d = 0;
  for (let i = 0; i < ea.length; i++) d |= ea[i] ^ eb[i];
  return d === 0;
}
const safeName = (n: string) => n.normalize("NFKD").replace(/[^\w.\-]+/g, "_").slice(-80) || "bild.jpg";

Deno.serve(async (req) => {
  if (!TOKEN || !safeEqual(req.headers.get("x-capture-token") ?? "", TOKEN)) return json({ error: "Nicht erlaubt" }, 401);
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  let body: { resource?: { name?: string; description?: string }; note?: { body?: string; images?: { name: string; type: string; b64: string }[] } };
  try { body = await req.json(); } catch { return json({ error: "Ungültiges JSON" }, 400); }
  const rname = (body.resource?.name ?? "").trim();
  const text = (body.note?.body ?? "").trim();
  const images = body.note?.images ?? [];
  if (!rname || !text) return json({ error: "resource.name und note.body nötig" }, 400);
  if (images.length > 10) return json({ error: "zu viele Bilder" }, 400);

  const { data: users, error: ue } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (ue || !users.users.length) return json({ error: "Kein Konto gefunden" }, 500);
  const userId = users.users[0].id;

  // Ressource finden oder anlegen
  const { data: found, error: fe } = await supabase.from("resources").select("id").eq("user_id", userId).ilike("name", rname).limit(1);
  if (fe) return json({ error: fe.message }, 500);
  let resourceId = found?.[0]?.id as string | undefined;
  let createdResource = false;
  if (!resourceId) {
    const { data, error } = await supabase.from("resources")
      .insert({ user_id: userId, name: rname, description: body.resource?.description?.trim() || null }).select("id").single();
    if (error) return json({ error: "Ressource: " + error.message }, 500);
    resourceId = data.id;
    createdResource = true;
  }

  // Doppelte überspringen
  const { data: dup, error: de } = await supabase.from("notes").select("id").eq("user_id", userId).eq("resource_id", resourceId).eq("body", text).limit(1);
  if (de) return json({ error: de.message }, 500);
  if (dup?.length) return json({ ok: true, skipped: true, createdResource });

  const { data: note, error: ne } = await supabase.from("notes").insert({ user_id: userId, resource_id: resourceId, body: text }).select("id").single();
  if (ne) return json({ error: "Notiz: " + ne.message }, 500);

  let nImages = 0;
  for (const img of images) {
    const bytes = Uint8Array.from(atob(img.b64), (c) => c.charCodeAt(0));
    const id = crypto.randomUUID();
    const path = `${userId}/${note.id}/${id}-${safeName(img.name)}`;
    const up = await supabase.storage.from("attachments").upload(path, bytes, { contentType: img.type, upsert: false });
    if (up.error) return json({ error: "Bild: " + up.error.message, noteId: note.id }, 500);
    const { error } = await supabase.from("attachments").insert({
      id, user_id: userId, note_id: note.id, file_name: img.name, mime_type: img.type, size_bytes: bytes.length, storage_path: path,
    });
    if (error) {
      await supabase.storage.from("attachments").remove([path]);
      return json({ error: "Anhang: " + error.message, noteId: note.id }, 500);
    }
    nImages++;
  }
  return json({ ok: true, createdResource, images: nImages });
});
