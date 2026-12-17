// ============================================================
// Edge Function "capture": Eingangstür für die Schnellerfassung
//
//   GET  ...?format=text   -> Namen deiner Areas, eine pro Zeile
//   GET                    -> Areas als JSON (id + name)
//   POST {title, area}     -> legt eine Aufgabe an (area = Name der Area)
//   POST {title, area_id}  -> wie oben, aber mit der id der Area
//   POST {note, area}      -> legt eine Notiz an (nur Text, max. 20000 Zeichen)
//   POST {kind, text, area} -> kind = "Aufgabe" oder "Notiz" (Groß/Klein egal), text = der Inhalt
//   Ohne Angabe von area/area_id landet der Eintrag in der Ausweich-Area "Unsortiert" (wird angelegt, falls es sie nicht gibt).
//   Ist eine Area angegeben, aber unbekannt, kommt weiter ein Fehler (404), damit sich Tippfehler nicht still verstecken.
//   Jede Antwort enthält "message" (kurzer Text zum Anzeigen, z. B. in einer Mitteilung des Kurzbefehls).
//
// Schutz: Jede Anfrage braucht den Header "x-capture-token" mit dem
// geheimen Code (Secret CAPTURE_TOKEN). Der Datenbank-Schlüssel
// bleibt auf dem Server und verlässt ihn nie.
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";

// Server-Schlüssel: bevorzugt der neue (SUPABASE_SECRET_KEYS), sonst der alte.
function serverKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const value = keys.default ?? Object.values(keys)[0];
    if (typeof value === "string" && value) return value;
  } catch { /* weiter mit dem alten Schlüssel */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  serverKey(),
  { auth: { persistSession: false } },
);
const CAPTURE_TOKEN = Deno.env.get("CAPTURE_TOKEN") ?? "";
const FALLBACK_AREA = "Unsortiert";

function json(body: Record<string, unknown>, status = 200): Response {
  if (body.message === undefined && typeof body.error === "string") body = { ...body, message: "Fehler: " + body.error };
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

// Vergleich in konstanter Zeit, damit der Code nicht durch Zeitmessung erraten werden kann.
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

// Es gibt nur ein Konto (Registrierung ist gesperrt): das erste und einzige.
async function ownerId(): Promise<string | null> {
  const { data, error } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1 });
  if (error || !data.users.length) return null;
  return data.users[0].id;
}

Deno.serve(async (req) => {
  const token = req.headers.get("x-capture-token") ?? "";
  if (!CAPTURE_TOKEN || !safeEqual(token, CAPTURE_TOKEN)) {
    return json({ error: "Nicht erlaubt" }, 401);
  }

  const userId = await ownerId();
  if (!userId) return json({ error: "Kein Konto gefunden" }, 500);

  const { data: areas, error: areaError } = await supabase
    .from("areas")
    .select("id, name, sort_order")
    .eq("user_id", userId)
    .order("sort_order")
    .order("name");
  if (areaError) return json({ error: areaError.message }, 500);

  if (req.method === "GET") {
    if (new URL(req.url).searchParams.get("format") === "text") {
      return new Response((areas ?? []).map((a) => a.name).join("\n"), {
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    return json({ areas });
  }

  if (req.method === "POST") {
    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return json({ error: "Ungültiges JSON" }, 400);
    }

    const kind = String(body.kind ?? "").trim().toLowerCase();
    if (!["", "aufgabe", "task", "notiz", "note"].includes(kind)) {
      return json({ error: "kind muss Aufgabe oder Notiz sein" }, 400);
    }
    const isNote = body.note !== undefined || kind === "notiz" || kind === "note";
    const given = String(body.text ?? "").trim();
    const title = String(body.title ?? given).trim();
    const noteText = String(body.note ?? given).trim();
    if (isNote) {
      if (!noteText || noteText.length > 20000) {
        return json({ error: "note fehlt oder ist zu lang (max. 20000 Zeichen)" }, 400);
      }
    } else if (!title || title.length > 500) {
      return json({ error: "title fehlt oder ist zu lang (max. 500 Zeichen)" }, 400);
    }

    const wantedName = String(body.area ?? "").trim().toLowerCase();
    let matches: { id: string; name: string }[];
    if (!body.area_id && wantedName === "") {
      // Keine Area angegeben: Ausweich-Area verwenden, bei Bedarf neu anlegen (ans Ende der Liste)
      let fallback = (areas ?? []).find((a) => a.name.trim().toLowerCase() === FALLBACK_AREA.toLowerCase());
      if (!fallback) {
        const last = Math.max(0, ...(areas ?? []).map((a) => a.sort_order ?? 0));
        const { data: created, error: createError } = await supabase
          .from("areas")
          .insert({ user_id: userId, name: FALLBACK_AREA, sort_order: last + 1 })
          .select("id, name, sort_order")
          .single();
        if (createError) return json({ error: createError.message }, 500);
        fallback = created;
      }
      matches = [fallback];
    } else {
      matches = (areas ?? []).filter((a) =>
        body.area_id ? a.id === String(body.area_id) : a.name.trim().toLowerCase() === wantedName
      );
    }
    if (matches.length === 0) return json({ error: "Area nicht gefunden" }, 404);
    if (matches.length > 1) return json({ error: "Area-Name ist nicht eindeutig" }, 409);

    if (isNote) {
      const { data: note, error: noteError } = await supabase
        .from("notes")
        .insert({ user_id: userId, area_id: matches[0].id, body: noteText })
        .select("id")
        .single();
      if (noteError) return json({ error: noteError.message }, 500);
      return json({ ok: true, note, area: matches[0].name, message: "Notiz gespeichert (" + matches[0].name + ")" }, 201);
    }

    const { data: task, error } = await supabase
      .from("tasks")
      .insert({ user_id: userId, area_id: matches[0].id, title })
      .select("id, title")
      .single();
    if (error) return json({ error: error.message }, 500);

    return json({ ok: true, task, area: matches[0].name, message: "Aufgabe gespeichert (" + matches[0].name + ")" }, 201);
  }

  return json({ error: "Methode nicht erlaubt" }, 405);
});
