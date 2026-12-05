// ============================================================
// Edge Function "import-details": EINMALIGE Hilfe, um fehlende Texte aus Notion nachzutragen.
// Wird nach dem Import wieder gelöscht.
//
//   POST { dry?: true, items: [ {kind, title, created, text} ] }
//     kind    = "task" oder "note"
//     title   = Titel der Aufgabe bzw. erste Zeile der Notiz (so wie beim ersten Import)
//     created = ISO-Zeitpunkt der Erstellung (zusammen mit dem Titel findet die Funktion den Eintrag)
//     text    = der Text aus Notion (Aufgabe: kommt in "Details", Notiz: wird unter die erste Zeile gehängt)
//   Es wird nur ergänzt, was noch leer ist: ein zweiter Lauf ändert nichts.
//   Mit "dry": true wird nichts geschrieben, es kommen nur die Zahlen zurück.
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

type Item = { kind: string; title: string; created?: string; text: string };
type Row = { id: string; text: string; details: string | null; created_at: string };

Deno.serve(async (req) => {
  if (!TOKEN || !safeEqual(req.headers.get("x-capture-token") ?? "", TOKEN)) return json({ error: "Nicht erlaubt" }, 401);
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  let body: { dry?: boolean; items?: Item[] };
  try { body = await req.json(); } catch { return json({ error: "Ungültiges JSON" }, 400); }
  const items = body.items ?? [];
  if (!Array.isArray(items) || items.length > 200) return json({ error: "items fehlt oder zu viele (max. 200)" }, 400);

  const { data: users, error: ue } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (ue || !users.users.length) return json({ error: "Kein Konto gefunden" }, 500);
  const userId = users.users[0].id;

  async function load(table: "tasks" | "notes") {
    const cols = table === "tasks" ? "id, title, details, created_at" : "id, body, created_at";
    const out: Row[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase.from(table).select(cols).eq("user_id", userId).range(from, from + 999);
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as unknown as Record<string, string | null>[]) {
        out.push({ id: r.id as string, text: (r.title ?? r.body ?? "") as string, details: r.details ?? null, created_at: r.created_at as string });
      }
      if ((data ?? []).length < 1000) break;
    }
    return out;
  }
  let tasks: Row[], notes: Row[];
  try { tasks = await load("tasks"); notes = await load("notes"); }
  catch (e) { return json({ error: String((e as Error).message) }, 500); }

  const stat = { updated_tasks: 0, updated_notes: 0, already_there: 0, not_found: 0, too_long: 0, empty: 0 };
  for (const it of items) {
    const text = String(it.text ?? "").trim();
    const title = String(it.title ?? "").trim();
    if (!text) { stat.empty++; continue; }
    const t = it.created ? new Date(it.created).getTime() : NaN;
    if (isNaN(t)) return json({ error: "Ungültiges Datum: " + it.created }, 400);
    if (it.kind === "note") {
      const hit = notes.find((n) => new Date(n.created_at).getTime() === t && (n.text.trim() === title || n.text.startsWith(title + "\n\n")));
      if (!hit) { stat.not_found++; continue; }
      if (hit.text.trim() !== title) { stat.already_there++; continue; }       // schon ergänzt oder von Hand bearbeitet
      const full = title + "\n\n" + text;
      if (full.length > 20000) { stat.too_long++; continue; }
      if (!body.dry) {
        const { error } = await supabase.from("notes").update({ body: full }).eq("id", hit.id).eq("user_id", userId);
        if (error) return json({ error: "Notiz: " + error.message }, 500);
      }
      stat.updated_notes++;
    } else {
      const hit = tasks.find((n) => new Date(n.created_at).getTime() === t && n.text.trim() === title);
      if (!hit) { stat.not_found++; continue; }
      if ((hit.details ?? "").trim()) { stat.already_there++; continue; }
      if (text.length > 5000) { stat.too_long++; continue; }
      if (!body.dry) {
        const { error } = await supabase.from("tasks").update({ details: text }).eq("id", hit.id).eq("user_id", userId);
        if (error) return json({ error: "Aufgabe: " + error.message }, 500);
      }
      stat.updated_tasks++;
    }
  }
  return json({ ok: true, dry: !!body.dry, ...stat });
});
