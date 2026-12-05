// ============================================================
// Edge Function "import-notion": EINMALIGE Hilfe für den Import aus Notion.
// Wird nach dem Import wieder gelöscht.
//
//   POST { areas: ["Name", ...], items: [ {kind, title, area, due, created, tags:[...]} ] }
//     kind    = "task" oder "note" (bei "note" ist title der Notiztext)
//     area    = Name der Area (fehlende Areas aus "areas" werden angelegt)
//     due     = "YYYY-MM-DD" oder leer
//     created = ISO-Zeitpunkt oder leer
//     tags    = Liste von Tag-Namen (fehlende Tags werden angelegt)
//   Doppelte werden übersprungen (gleicher Titel + gleiche Erstellzeit): ein zweiter Lauf legt nichts doppelt an.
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

type Item = { kind: string; title: string; area: string; due?: string; created?: string; tags?: string[] };

Deno.serve(async (req) => {
  if (!TOKEN || !safeEqual(req.headers.get("x-capture-token") ?? "", TOKEN)) return json({ error: "Nicht erlaubt" }, 401);
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  let body: { areas?: string[]; items?: Item[] };
  try { body = await req.json(); } catch { return json({ error: "Ungültiges JSON" }, 400); }
  const items = body.items ?? [];
  if (!Array.isArray(items) || items.length > 1000) return json({ error: "items fehlt oder zu viele (max. 1000)" }, 400);

  const { data: users, error: ue } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (ue || !users.users.length) return json({ error: "Kein Konto gefunden" }, 500);
  const userId = users.users[0].id;

  // Areas: vorhandene laden, fehlende anlegen
  const { data: existingAreas, error: ae } = await supabase.from("areas").select("id, name").eq("user_id", userId);
  if (ae) return json({ error: ae.message }, 500);
  const areaId = new Map<string, string>((existingAreas ?? []).map((a) => [a.name.trim().toLowerCase(), a.id]));
  const createdAreas: string[] = [];
  for (const name of body.areas ?? []) {
    const key = name.trim().toLowerCase();
    if (!key || areaId.has(key)) continue;
    const { data, error } = await supabase.from("areas").insert({ user_id: userId, name: name.trim() }).select("id").single();
    if (error) return json({ error: "Area " + name + ": " + error.message }, 500);
    areaId.set(key, data.id);
    createdAreas.push(name.trim());
  }

  // Tags: vorhandene laden, fehlende anlegen
  const { data: existingTags, error: te } = await supabase.from("tags").select("id, name").eq("user_id", userId);
  if (te) return json({ error: te.message }, 500);
  const tagId = new Map<string, string>((existingTags ?? []).map((t) => [t.name.toLowerCase(), t.id]));
  const wanted = new Set<string>();
  for (const it of items) for (const t of it.tags ?? []) wanted.add(t.trim());
  for (const name of wanted) {
    if (!name || tagId.has(name.toLowerCase())) continue;
    const { data, error } = await supabase.from("tags").insert({ user_id: userId, name }).select("id").single();
    if (error) return json({ error: "Tag " + name + ": " + error.message }, 500);
    tagId.set(name.toLowerCase(), data.id);
  }

  // Schon Vorhandenes (Titel + Erstellzeit) überspringen
  const seen = new Set<string>();
  for (const [table, col] of [["tasks", "title"], ["notes", "body"]] as const) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from(table).select(`${col}, created_at`).eq("user_id", userId).range(from, from + 999);
      if (error) return json({ error: error.message }, 500);
      for (const r of data ?? []) seen.add(table + "|" + (r as Record<string, string>)[col] + "|" + new Date(r.created_at).getTime());
      if ((data ?? []).length < 1000) break;
    }
  }

  const tasks: { row: Record<string, unknown>; tags: string[] }[] = [];
  const notes: { row: Record<string, unknown>; tags: string[] }[] = [];
  let skipped = 0;
  for (const it of items) {
    const aid = areaId.get((it.area ?? "").trim().toLowerCase());
    if (!aid) return json({ error: "Area nicht gefunden: " + it.area }, 400);
    const text = String(it.title ?? "").trim();
    if (!text) { skipped++; continue; }
    const created = it.created ? new Date(it.created) : new Date();
    if (isNaN(created.getTime())) return json({ error: "Ungültiges Datum: " + it.created }, 400);
    const isNote = it.kind === "note";
    if (seen.has((isNote ? "notes" : "tasks") + "|" + text + "|" + created.getTime())) { skipped++; continue; }
    const tags = [...new Set((it.tags ?? []).map((t) => t.trim()).filter(Boolean))];
    if (isNote) {
      notes.push({ row: { user_id: userId, area_id: aid, body: text, created_at: created.toISOString(), updated_at: created.toISOString() }, tags });
    } else {
      const due = it.due && /^\d{4}-\d{2}-\d{2}$/.test(it.due) ? it.due : null;
      tasks.push({ row: { user_id: userId, area_id: aid, title: text, due_date: due, created_at: created.toISOString(), updated_at: created.toISOString() }, tags });
    }
  }

  async function insertAll(table: "tasks" | "notes", link: "task_tags" | "note_tags", col: "task_id" | "note_id", list: typeof tasks) {
    for (let i = 0; i < list.length; i += 200) {
      const chunk = list.slice(i, i + 200);
      const { data, error } = await supabase.from(table).insert(chunk.map((c) => c.row)).select("id");
      if (error || !data || data.length !== chunk.length) throw new Error(table + ": " + (error?.message ?? "Anzahl passt nicht"));
      const links: Record<string, string>[] = [];
      chunk.forEach((c, k) => c.tags.forEach((t) => links.push({ [col]: data[k].id, tag_id: tagId.get(t.toLowerCase())!, user_id: userId })));
      if (links.length) {
        const { error: le } = await supabase.from(link).insert(links);
        if (le) throw new Error(link + ": " + le.message);
      }
    }
  }
  try {
    await insertAll("tasks", "task_tags", "task_id", tasks);
    await insertAll("notes", "note_tags", "note_id", notes);
  } catch (e) {
    return json({ error: String((e as Error).message) }, 500);
  }
  return json({ ok: true, tasks: tasks.length, notes: notes.length, skipped, areas_created: createdAreas });
});
