// ============================================================
// Edge Function "daily-digest": Morgen-Übersicht als Mitteilung (Web-Push).
//
//   Zeitplan (pg_cron, siehe 14_digest_retry.sql) ruft sie alle 30 Minuten von 05:00 bis 08:30 UTC auf. Sie schickt nur
//   zwischen 07:30 und 09:30 Uhr deutscher Zeit (Sommer- und Winterzeit stimmen automatisch) und höchstens einmal pro Tag
//   und Person (Tabelle push_log). Klappt der Versand beim ersten Mal nicht (kein Gerät erreicht), wird der Tag wieder
//   freigegeben und der nächste Aufruf versucht es erneut.
//   Inhalt: offene Aufgaben, die heute fällig oder überfällig sind. Ist nichts fällig, kommt nichts.
//
//   Zweiter Zweck (mode "reminder"): Nachmittags-Erinnerung. Ein stündlicher Aufruf (pg_cron, siehe 16_reminders.sql) schickt um
//   16:00, 18:00 und 20:00 Uhr deutscher Zeit alle offenen Aufgaben, die überfällig oder "Dringend" sind. Ist nichts davon
//   offen, kommt nichts. Kein Eintrag in push_log: jede volle Stunde gibt es nur einen Aufruf.
//
//   POST { test: true } mit der Anmeldung der App (Authorization: Bearer <Sitzung>): schickt sofort eine
//   Testmitteilung an die Geräte dieser Person, ohne Uhrzeit-Prüfung.
//
// Geheimnisse (Edge Function Secrets): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY. "Verify JWT" ist aus (Zeitplan hat keine Anmeldung).
// ============================================================
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

function serverKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    const value = keys.default ?? Object.values(keys)[0];
    if (typeof value === "string" && value) return value;
  } catch { /* weiter mit dem alten Schlüssel */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, serverKey(), { auth: { persistSession: false } });
webpush.setVapidDetails(Deno.env.get("SUPABASE_URL")!, Deno.env.get("VAPID_PUBLIC_KEY")!, Deno.env.get("VAPID_PRIVATE_KEY")!);

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};
function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json; charset=utf-8" } });
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
function list(titles: string[], max: number): string {
  const shown = titles.slice(0, max).map((t) => clip(t, 38));
  return shown.join(", ") + (titles.length > max ? ` (+${titles.length - max})` : "");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "Nur POST" }, 405);
  const body = await req.json().catch(() => ({}));

  const now = new Date();
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(now); // YYYY-MM-DD
  const [hour, minute] = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .format(now).split(":").map(Number);
  const minutes = hour * 60 + minute; // Minuten seit Mitternacht, deutsche Zeit

  let onlyUser: string | null = null;
  const test = body?.test === true;
  const reminder = body?.mode === "reminder";
  if (reminder && !test && (![16, 18, 20].includes(hour) || minute >= 20)) {
    return json({ ok: true, skipped: "Keine Erinnerungszeit (16, 18, 20 Uhr)", hour, minute });
  }
  if (test) {
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "");
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data.user) return json({ error: "Nicht erlaubt" }, 401);
    onlyUser = data.user.id;
  } else if (!reminder && (minutes < 7 * 60 + 30 || minutes >= 9 * 60 + 30)) {
    return json({ ok: true, skipped: "Außerhalb 07:30 bis 09:30", hour, minute });
  }

  let q = supabase.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth");
  if (onlyUser) q = q.eq("user_id", onlyUser);
  const { data: subs, error: se } = await q;
  if (se) return json({ error: se.message }, 500);
  const byUser = new Map<string, typeof subs>();
  for (const s of subs ?? []) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s]);

  const result = { users: 0, sent: 0, removed: 0, nothing_due: 0, already: 0, failed: 0, retry: 0 };
  const errors: string[] = [];
  for (const [userId, devices] of byUser) {
    if (reminder) {
      // Nur überfällige oder dringende offene Aufgaben (Dringend = Stufe 2), dringende zuerst.
      const { data: items, error: re } = await supabase.from("tasks").select("title, due_date, priority")
        .eq("user_id", userId).eq("status", "open").or(`due_date.lt.${today},priority.eq.2`)
        .order("priority", { ascending: false }).order("due_date", { ascending: true, nullsFirst: false }).limit(200);
      if (re) { result.failed++; continue; }
      const urgent = (items ?? []).filter((t) => t.priority === 2).map((t) => t.title as string);
      const lateOnly = (items ?? []).filter((t) => t.priority !== 2).map((t) => t.title as string);
      if (!urgent.length && !lateOnly.length && !test) { result.nothing_due++; continue; }
      result.users++;
      const n = urgent.length + lateOnly.length;
      const parts: string[] = [];
      if (urgent.length) parts.push(`Dringend (${urgent.length}): ${list(urgent, 4)}`);
      if (lateOnly.length) parts.push(`Überfällig (${lateOnly.length}): ${list(lateOnly, urgent.length ? 2 : 4)}`);
      const title = (test ? "Test: " : "") + (n ? `${n} ${n === 1 ? "Aufgabe braucht" : "Aufgaben brauchen"} dich` : "Nichts überfällig oder dringend");
      const text = parts.join("\n") || "Es klappt. Gerade ist nichts überfällig oder dringend.";
      const payload = JSON.stringify({ title, body: text, url: "./", tag: "reminder" });
      for (const d of devices ?? []) {
        try {
          await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, { TTL: 2 * 3600 });
          result.sent++;
        } catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) { await supabase.from("push_subscriptions").delete().eq("id", d.id); result.removed++; }
          else { result.failed++; if (errors.length < 3) errors.push(`${code ?? "?"}: ${String((e as Error).message).slice(0, 120)}`); }
        }
      }
      continue;
    }
    const { data: tasks, error: te } = await supabase.from("tasks").select("title, due_date, priority")
      .eq("user_id", userId).eq("status", "open").lte("due_date", today).order("due_date").order("priority", { ascending: false }).limit(200);
    if (te) { result.failed++; continue; }
    const due = (tasks ?? []).filter((t) => t.due_date === today).map((t) => t.title as string);
    const late = (tasks ?? []).filter((t) => t.due_date !== today).map((t) => t.title as string);
    // Tag für diese Person reservieren (auch wenn nichts fällig ist, damit später am Vormittag nichts mehr kommt)
    if (!test) {
      const { error: le } = await supabase.from("push_log").insert({ user_id: userId, day: today });
      if (le) { if (le.code === "23505") result.already++; else result.failed++; continue; }   // schon erledigt
    }
    if (!due.length && !late.length && !test) { result.nothing_due++; continue; }
    result.users++;
    const n = due.length + late.length;
    let title: string, text: string;
    if (!n) { title = "Testmitteilung"; text = "Es klappt. Heute ist nichts fällig."; }
    else {
      title = due.length ? `Heute ${due.length} ${due.length === 1 ? "Aufgabe" : "Aufgaben"} fällig` : `${late.length} überfällig`;
      const parts: string[] = [];
      if (due.length) parts.push(list(due, 5));
      if (late.length) parts.push(`Überfällig (${late.length}): ${list(late, due.length ? 2 : 4)}`);
      text = parts.join("\n");
      if (test) title = "Test: " + title;
    }
    const payload = JSON.stringify({ title, body: text, url: "./" });
    let sentHere = 0;
    for (const d of devices ?? []) {
      try {
        await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, { TTL: 6 * 3600 });
        result.sent++; sentHere++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) { await supabase.from("push_subscriptions").delete().eq("id", d.id); result.removed++; }
        else { result.failed++; if (errors.length < 3) errors.push(`${code ?? "?"}: ${String((e as Error).message).slice(0, 120)}`); }
      }
    }
    // Hat kein Gerät die Mitteilung bekommen, den Tag wieder freigeben: der nächste Aufruf (30 Minuten später) versucht es noch einmal.
    if (!test && sentHere === 0 && (devices ?? []).length > 0) {
      await supabase.from("push_log").delete().eq("user_id", userId).eq("day", today);
      result.retry++;
    }
  }
  return json({ ok: true, today, hour, minute, test, ...result, errors });
});
