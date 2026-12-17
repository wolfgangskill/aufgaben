"use strict";

// ============================================================
// Aufgaben-App (Modul 1 des Alltags-Systems)
// Reines JavaScript, kein Build-Schritt. Daten liegen in Supabase.
// ============================================================

// Bei jeder Veröffentlichung erhöhen, zusammen mit CACHE in sw.js. Wird neben dem App-Namen angezeigt.
const APP_VERSION = "38";

const sb = window.supabase.createClient(window.APP_CONFIG.url, window.APP_CONFIG.key);

// Nur diese Spalten laden (die Suchspalte "search" wird nicht mit übertragen).
const TASK_COLS = "id, area_id, resource_id, project_id, title, details, status, due_date, priority, repeat_unit, repeat_every, next_task_id, completed_at, created_at, updated_at";
const NOTE_COLS = "id, area_id, project_id, resource_id, body, pinned_at, created_at, updated_at";
// Mit eingebetteten Tag-Verknüpfungen (ein Aufruf liefert Eintrag und seine Tags).
const TASK_SEL = TASK_COLS + ", task_tags(tag_id), note_tasks(note_id)";
const NOTE_SEL = NOTE_COLS + ", note_tags(tag_id), note_tasks(task_id), attachments(id, file_name, mime_type, size_bytes, storage_path)";
// Aus der Antwort der Datenbank wird ein Eintrag mit einfacher Liste tag_ids.
const normTask = ({ task_tags, note_tasks, ...r }) => ({
  ...r, tag_ids: (task_tags ?? []).map((x) => x.tag_id), note_ids: (note_tasks ?? []).map((x) => x.note_id),
});
const normNote = ({ note_tags, note_tasks, attachments, ...r }) => ({
  ...r, tag_ids: (note_tags ?? []).map((x) => x.tag_id), task_ids: (note_tasks ?? []).map((x) => x.task_id),
  files: attachments ?? [],
});

// Schalter für optionale Bereiche. false = in der Oberfläche ausgeblendet (Daten und Code bleiben erhalten).
// Zum Wiedereinschalten auf true setzen, APP_VERSION und CACHE in sw.js erhöhen und hochladen.
const FEATURES = { projects: false, resources: true, tags: false };
const COL_TAGS = FEATURES.tags ? "Tags" : ""; // Spaltenüberschrift; die Spalte zeigt auch 🔗 📎 📝

// Projekte (PARA): gehören zu genau einer Area; archiviert = archived_at gesetzt.
const PROJECT_COLS = "id, area_id, name, goal, due_date, folder, archived_at, created_at, updated_at";

// Ressourcen (PARA): Wissenssammlungen ohne Area; archiviert = archived_at gesetzt.
const RESOURCE_COLS = "id, name, description, folder, archived_at, created_at, updated_at";

const PRIORITIES = [
  { value: 0, label: "Normal" },
  { value: 1, label: "Hoch" },
  { value: 2, label: "Dringend" },
];

// ---------- Kleine Helfer ----------

const root = document.getElementById("app");

// Baut ein Element. Texte werden immer als Text eingefügt (nie als HTML) -> kein Einschleusen von Code.
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

const CHECK_SVG = () => {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", "M5 12.5l4.5 4.5L19 7.5");
  p.setAttribute("fill", "none");
  p.setAttribute("stroke", "currentColor");
  p.setAttribute("stroke-width", "3");
  p.setAttribute("stroke-linecap", "round");
  p.setAttribute("stroke-linejoin", "round");
  svg.append(p);
  return svg;
};

// Hinweis unten. Als "popover" liegt er in der obersten Ebene und bleibt auch über geöffneten Dialogen sichtbar.
let toastTimer;
function toast(message, isError = false) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.className = "show" + (isError ? " error" : "");
  try { if (el.showPopover && !el.matches(":popover-open")) el.showPopover(); } catch { /* ältere Browser */ }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.className = "";
    try { if (el.hidePopover && el.matches(":popover-open")) el.hidePopover(); } catch { /* ältere Browser */ }
  }, isError ? 5000 : 2200);
}

// ---------- Datum (nur Datum, ohne Uhrzeit; immer Ortszeit) ----------
const pad = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
// "Diese Woche" = der kommende Sonntag (Woche beginnt am Montag).
const endOfWeek = () => { const t = startOfToday(); return addDays(t, 6 - ((t.getDay() + 6) % 7)); };

function dueOptions() {
  const t = startOfToday();
  const opts = [
    { label: "Heute", value: iso(t) },
    { label: "Morgen", value: iso(addDays(t, 1)) },
  ];
  const ew = endOfWeek();
  if (ew > addDays(t, 1)) opts.push({ label: "Diese Woche", value: iso(ew) });
  return opts;
}

function dueLabel(str) {
  const d = parseISO(str);
  const diff = Math.round((d - startOfToday()) / 86400000);
  if (diff === 0) return "Heute";
  if (diff === 1) return "Morgen";
  if (diff === -1) return "Gestern";
  if (diff > 1 && diff < 7) return new Intl.DateTimeFormat("de-DE", { weekday: "long" }).format(d);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", year: sameYear ? undefined : "numeric" }).format(d);
}

// ---------- Wiederholung ----------
const REPEAT_UNITS = [
  { key: "day", label: "Täglich", every: "Tage" },
  { key: "week", label: "Wöchentlich", every: "Wochen" },
  { key: "month", label: "Monatlich", every: "Monate" },
  { key: "year", label: "Jährlich", every: "Jahre" },
];
function repeatLabel(t) {
  const u = REPEAT_UNITS.find((x) => x.key === t.repeat_unit);
  if (!u) return "";
  return t.repeat_every > 1 ? `Alle ${t.repeat_every} ${u.every}` : u.label;
}
// Nächster Termin: erster Termin der Reihe (Fälligkeit + n mal Abstand), der nach heute liegt.
// Monate und Jahre behalten den Tag des Monats (31. wird im Februar der 28./29.).
function nextRepeatDate(dueStr, unit, every, todayStr) {
  const base = parseISO(dueStr);
  const step = (k) => {
    if (unit === "day") return addDays(base, k * every);
    if (unit === "week") return addDays(base, k * every * 7);
    const months = unit === "month" ? k * every : k * every * 12;
    const last = new Date(base.getFullYear(), base.getMonth() + months + 1, 0).getDate();
    return new Date(base.getFullYear(), base.getMonth() + months, Math.min(base.getDate(), last));
  };
  let k = 1;
  while (iso(step(k)) <= todayStr) k++;
  return iso(step(k));
}

// ---------- Zustand ----------
let areas = [];
let openTasks = [];
let doneTasks = [];
let collapsedGroups = new Set(); // eingeklappte Fälligkeits-Gruppen in der Aufgabenliste (overdue, today, …)
let view = { type: "open", areaId: null }; // open | today | done | area | resource | bucket (bucket: overdue | today | week | later | none)
let appMounted = false;
// Übersicht: Diagramme ein- oder ausgeklappt (null = Standard: am Mac auf, auf dem Handy zu). Merkt sich die letzte Wahl auf diesem Gerät.
let dashFold = (() => { try { const v = localStorage.getItem("dashFold"); return v === null ? null : v === "1"; } catch { return null; } })();
let ui = {};          // Verweise auf Bereiche der Oberfläche

// Notizen
let notes = [];
let notesError = null;            // Meldung, falls die Tabelle "notes" nicht erreichbar ist
let page = "dash";                // dash | tasks | notes | projects | areas | resources (die App startet immer mit der Übersicht)
let noteView = { areaId: null, resourceId: null }; // beide null = alle

// Projekte
let projects = [];                // nach Name sortiert
let projectsError = null;
let projectView = { archived: false };
const sortProjects = () => projects.sort((a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" }));
const projectName = (id) => projects.find((p) => p.id === id)?.name;
const projectOf = (id) => projects.find((p) => p.id === id);

// Areas-Seite: null = Liste aller Areas, sonst die Ansicht einer Area
let areaPageId = null;

// Ressourcen
let resources = [];               // nach Name sortiert
let resourcesError = null;
let resourceView = { archived: false };
let resourcePageId = null;
const sortResources = () => resources.sort((a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" }));
const resourceOf = (id) => resources.find((r) => r.id === id);

// Tags
let tags = [];                    // [{ id, name }], nach Name sortiert
let tagsError = null;
const sortTags = () => tags.sort((a, b) => a.name.localeCompare(b.name, "de", { sensitivity: "base" }));
const tagLabel = (id) => "#" + (tags.find((t) => t.id === id)?.name ?? "?");

// Suche
let searchQuery = "";
let searchResults = [];
let searchPending = false;
let searchSeq = 0;
let searchTimer;
const isSearching = () => searchQuery.length >= 2;

const areaName = (id) => areas.find((a) => a.id === id)?.name ?? "?";
// Jede Area hat eine feste Farbe aus einer Palette von 10. Die Reihenfolge richtet sich nach dem Anlegen der Area,
// darum ändert sich eine Farbe nicht, wenn eine neue Area dazukommt (CSS: .ac-0 bis .ac-9).
const AREA_COLORS = 10;
function areaColor(id) {
  const order = [...areas].sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || a.id.localeCompare(b.id));
  const i = order.findIndex((a) => a.id === id);
  return i < 0 ? "" : " ac ac-" + (i % AREA_COLORS);
}
const areaBadge = (id) => h("span", { class: "badge" + areaColor(id) }, areaName(id));
// Jede Aufgabe und Notiz gehört zu genau einer Area ODER einer Ressource (Ressourcen haben eine gemeinsame Farbe und ein ◆).
const placeName = (x) => (x.resource_id ? "◆ " + (resourceOf(x.resource_id)?.name ?? "?") : areaName(x.area_id));
const placeColor = (x) => (x.resource_id ? " ac ac-r" : areaColor(x.area_id));
const placeBadge = (x) => h("span", { class: "badge" + placeColor(x) }, placeName(x));
// Ressourcen, die zur Auswahl stehen (archivierte nur, wenn sie schon gewählt sind)
const pickableResources = (selectedId) => (FEATURES.resources ? resources.filter((r) => !r.archived_at || r.id === selectedId) : []);
const openCount = (pred) => openTasks.filter(pred).length;

function compareOpen(a, b) {
  if (a.due_date !== b.due_date) {
    if (!a.due_date) return 1;
    if (!b.due_date) return -1;
    return a.due_date < b.due_date ? -1 : 1;
  }
  if (a.priority !== b.priority) return b.priority - a.priority;
  return a.created_at < b.created_at ? 1 : -1;
}

// Fälligkeits-Gruppen für Übersicht und Listenansicht
const BUCKETS = [["overdue", "Überfällig"], ["today", "Heute"], ["week", "Diese Woche"], ["later", "Später"], ["none", "Ohne Datum"]];
function dueBucket(t, today = iso(startOfToday())) {
  if (!t.due_date) return "none";
  if (t.due_date < today) return "overdue";
  if (t.due_date === today) return "today";
  return t.due_date <= iso(endOfWeek()) ? "week" : "later";
}

function visibleTasks() {
  const today = iso(startOfToday());
  switch (view.type) {
    case "bucket": return openTasks.filter((t) => dueBucket(t, today) === view.bucket).sort(compareOpen);
    case "done": return [...doneTasks];
    case "today": return openTasks.filter((t) => t.due_date && t.due_date <= today).sort(compareOpen);
    case "area": return openTasks.filter((t) => t.area_id === view.areaId).sort(compareOpen);
    case "resource": return openTasks.filter((t) => t.resource_id === view.resourceId).sort(compareOpen);
    default: return [...openTasks].sort(compareOpen);
  }
}

// Ersetzt eine Aufgabe im lokalen Zustand (offen/erledigt je nach Status).
function applyTask(row) {
  // Antworten vom Speichern enthalten keine Verknüpfungen: die bisherigen bleiben erhalten.
  if (row.note_ids === undefined) row.note_ids = taskById(row.id)?.note_ids ?? [];
  extraTasks.delete(row.id);
  openTasks = openTasks.filter((t) => t.id !== row.id);
  doneTasks = doneTasks.filter((t) => t.id !== row.id);
  if (row.status === "done") {
    doneTasks.push(row);
    doneTasks.sort((a, b) => (a.completed_at < b.completed_at ? 1 : -1));
  } else {
    openTasks.push(row);
  }
}

// ---------- Offline-Kopie: letzter Datenstand auf dem Gerät (nur zum Ansehen ohne Internet) ----------
let offline = false;    // true, solange die Daten nicht erreichbar sind
let dataTime = null;    // Zeitpunkt (ms) des angezeigten Datenstands
const isNetworkError = (e) => !navigator.onLine || /fetch|network|load failed|timeout/i.test(e?.message ?? String(e ?? ""));
const idbOpen = () => new Promise((res, rej) => {
  const r = indexedDB.open("aufgaben-offline", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function idbRun(mode, fn) {
  try {
    const db = await idbOpen();
    const out = await new Promise((res, rej) => {
      const tx = db.transaction("kv", mode);
      const req = fn(tx.objectStore("kv"));
      tx.oncomplete = () => res(req?.result ?? null);
      tx.onerror = () => rej(tx.error);
    });
    db.close();
    return out;
  } catch { return null; } // ohne Speicher (z. B. privater Modus) läuft die App wie bisher, nur ohne Offline-Kopie
}
const idbSet = (key, val) => idbRun("readwrite", (st) => st.put(val, key));
const idbGet = (key) => idbRun("readonly", (st) => st.get(key));
const idbDel = (key) => idbRun("readwrite", (st) => st.delete(key));

// Ohne Verbindung: Beim frischen Start die gespeicherte Kopie zeigen; läuft die App schon, bleibt der bisherige Stand stehen.
async function showOffline() {
  offline = true;
  if (!areas.length && !openTasks.length && !notes.length) {
    const snap = await idbGet("snapshot");
    if (snap) {
      areas = snap.areas ?? []; openTasks = snap.openTasks ?? []; doneTasks = snap.doneTasks ?? []; notes = snap.notes ?? [];
      tags = snap.tags ?? []; projects = snap.projects ?? []; resources = snap.resources ?? [];
      sortTags(); sortProjects(); sortResources();
      dataTime = snap.savedAt ?? null;
    } else {
      toast("Keine Verbindung, und es gibt noch keine gespeicherten Daten.", true);
    }
  }
  render();
}
// Änderungen gehen nur mit Internet; so geht nichts verloren, was später nicht gespeichert werden kann.
function needOnline() {
  if (!offline) return false;
  toast("Ohne Internet geht das nicht. Du kannst die Daten nur ansehen.", true);
  return true;
}

// ---------- Daten laden und speichern ----------
const loadAll = () => Promise.all([
  sb.from("areas").select("*").order("sort_order").order("name"),
  sb.from("tasks").select(TASK_SEL).eq("status", "open"),
  sb.from("tasks").select(TASK_SEL).eq("status", "done").order("completed_at", { ascending: false }).limit(100),
  sb.from("notes").select(NOTE_SEL).order("updated_at", { ascending: false }).limit(500),
  sb.from("tags").select("id, name"),
  sb.from("projects").select(PROJECT_COLS),
  sb.from("resources").select(RESOURCE_COLS),
]);

async function load() {
  let res = null, failure = null;
  try { res = await loadAll(); } catch (e) { failure = e; }
  const err = failure ?? res[0].error ?? res[1].error ?? res[2].error;
  if (err) {
    if (isNetworkError(err)) await showOffline();
    else toast("Laden fehlgeschlagen: " + err.message, true);
    return;
  }
  const [a, o, d, nt, tg, pr, rs] = res;
  areas = a.data;
  openTasks = o.data.map(normTask);
  doneTasks = d.data.map(normTask);
  // Notizen und Tags getrennt behandeln: Fehlen die Tabellen, sollen die Aufgaben trotzdem funktionieren.
  notesError = nt.error ? nt.error.message : null;
  notes = nt.error ? [] : nt.data.map(normNote).sort(compareNotes);
  tagsError = tg.error ? tg.error.message : null;
  tags = tg.error ? [] : tg.data;
  sortTags();
  projectsError = pr.error ? pr.error.message : null;
  projects = pr.error ? [] : pr.data;
  sortProjects();
  resourcesError = rs.error ? rs.error.message : null;
  resources = rs.error ? [] : rs.data;
  sortResources();
  if (view.type === "area" && !areas.some((x) => x.id === view.areaId)) view = { type: "open", areaId: null };
  if (view.type === "resource" && !resources.some((x) => x.id === view.resourceId)) view = { type: "open", areaId: null };
  offline = false;
  dataTime = Date.now();
  idbSet("snapshot", { savedAt: dataTime, areas, openTasks, doneTasks, notes, tags, projects, resources }); // Kopie fürs Ansehen ohne Internet
  render();
}

// ---------- Tags: anlegen, auflösen, mit Einträgen verknüpfen ----------
// Liefert den Tag mit diesem Namen (ohne Unterschied zwischen Groß und Klein); legt ihn an, falls er fehlt.
async function ensureTag(name) {
  const find = () => tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
  let t = find();
  if (t) return t;
  const { data, error } = await sb.from("tags").insert({ name }).select("id, name").single();
  if (error) {
    if (error.code === "23505") { // gibt es schon (z. B. auf einem anderen Gerät angelegt)
      const r = await sb.from("tags").select("id, name");
      if (!r.error) { tags = r.data; sortTags(); t = find(); if (t) return t; }
    }
    throw error;
  }
  tags.push(data);
  sortTags();
  return data;
}

// Auswahl aus dem Tag-Feld (bestehende ids plus neue Namen) in eine Liste von ids umwandeln.
async function resolveTags(sel) {
  const ids = new Set(sel.ids);
  for (const name of sel.fresh) ids.add((await ensureTag(name)).id);
  return [...ids];
}

// Gleicht die Verknüpfungen eines Eintrags mit der neuen Auswahl ab (nur Unterschiede werden geschrieben).
async function syncTags(kind, itemId, newIds, oldIds) {
  const table = kind === "task" ? "task_tags" : "note_tags";
  const col = kind === "task" ? "task_id" : "note_id";
  const add = newIds.filter((x) => !oldIds.includes(x));
  const del = oldIds.filter((x) => !newIds.includes(x));
  if (add.length) {
    const { error } = await sb.from(table).insert(add.map((tag_id) => ({ [col]: itemId, tag_id })));
    if (error) throw error;
  }
  if (del.length) {
    const { error } = await sb.from(table).delete().eq(col, itemId).in("tag_id", del);
    if (error) throw error;
  }
}

async function createTask(values, tagSel) {
  const { data, error } = await sb.from("tasks").insert(values).select(TASK_COLS).single();
  if (error) throw error;
  let ids = [];
  try {
    if (tagSel) { ids = await resolveTags(tagSel); await syncTags("task", data.id, ids, []); }
  } catch (e) {
    applyTask({ ...data, tag_ids: [] }); render();
    throw new Error("Aufgabe gespeichert, aber Tags nicht: " + e.message);
  }
  applyTask({ ...data, tag_ids: ids });
  render();
}

async function updateTask(id, patch, tagSel) {
  const old = [...openTasks, ...doneTasks].find((t) => t.id === id);
  const { data, error } = await sb.from("tasks").update(patch).eq("id", id).select(TASK_COLS).single();
  if (error) throw error;
  let ids = old?.tag_ids ?? [];
  if (tagSel) {
    try {
      const wanted = await resolveTags(tagSel);
      await syncTags("task", id, wanted, ids);
      ids = wanted;
    } catch (e) {
      applyTask({ ...data, tag_ids: ids }); render();
      throw new Error("Änderung gespeichert, aber Tags nicht: " + e.message);
    }
  }
  applyTask({ ...data, tag_ids: ids });
  render();
}

async function deleteTask(id) {
  const { error } = await sb.from("tasks").delete().eq("id", id);
  if (error) throw error;
  openTasks = openTasks.filter((t) => t.id !== id);
  doneTasks = doneTasks.filter((t) => t.id !== id);
  extraTasks.delete(id);
  for (const n of notes) n.task_ids = (n.task_ids ?? []).filter((x) => x !== id); // Verknüpfungen sind in der Datenbank mitgelöscht
  render();
}

// Kleine Ja/Nein-Frage als Fenster. Ergebnis: true (Ja), false (Nein) oder null (abgebrochen, z. B. mit Escape).
function askChoice(title, text, yesLabel, noLabel) {
  return new Promise((resolve) => {
    const dlg = h("dialog");
    let answer = null;
    const pick = (v) => () => { answer = v; dlg.close(); };
    dlg.append(h("div", { class: "sheet" }, h("h2", {}, title), h("p", {}, text),
      h("div", { class: "row-actions" },
        h("button", { type: "button", class: "btn", onClick: pick(false) }, noLabel),
        h("button", { type: "button", class: "btn primary", onClick: pick(true) }, yesLabel))));
    dlg.addEventListener("close", () => resolve(answer));
    showDialog(dlg, { focusDialog: true });
  });
}

async function toggleDone(task) {
  if (needOnline()) return;
  const next = task.status === "done" ? "open" : "done";
  const before = { ...task };
  const repeating = next === "done" && task.repeat_unit && task.due_date;

  // Wieder öffnen, obwohl die nächste Aufgabe der Reihe schon angelegt ist: sonst gäbe es sie doppelt.
  let dropNext = null;   // die nächste Aufgabe, die entfernt wird (ihre Wiederholung geht auf diese hier über)
  if (next === "open" && task.next_task_id) {
    await ensureTasks([task.next_task_id]);
    const nt = taskById(task.next_task_id);
    if (nt && nt.status === "open") {
      const ok = await askChoice("Nächste Aufgabe schon angelegt",
        `Von dieser wiederkehrenden Aufgabe gibt es schon die nächste (${nt.due_date ? dueLabel(nt.due_date) : "ohne Datum"}). Soll sie entfernt werden, damit nichts doppelt ist?`,
        "Ja, entfernen", "Nein, beide behalten");
      if (ok === null) return;      // abgebrochen: nichts ändern
      if (ok) dropNext = nt;
    }
  }

  applyTask({ ...task, status: next, completed_at: next === "done" ? new Date().toISOString() : null, ...(next === "open" ? { next_task_id: null } : {}) });
  render();
  let created = null;
  try {
    if (next === "open" && task.next_task_id) {
      // Wiedereröffnet: Verknüpfung lösen; bei „entfernen“ übernimmt diese Aufgabe die Wiederholung zurück.
      const patch = { status: "open", next_task_id: null,
        ...(dropNext && task.due_date ? { repeat_unit: dropNext.repeat_unit, repeat_every: dropNext.repeat_every } : {}) };
      const { data, error } = await sb.from("tasks").update(patch).eq("id", task.id).select(TASK_COLS).single();
      if (error) throw error;
      applyTask({ ...data, tag_ids: task.tag_ids ?? [] });
      if (dropNext) {
        const del = await sb.from("tasks").delete().eq("id", dropNext.id);
        if (del.error) toast("Wieder geöffnet, aber die nächste Aufgabe ließ sich nicht entfernen: " + del.error.message, true);
        else {
          openTasks = openTasks.filter((t) => t.id !== dropNext.id);
          doneTasks = doneTasks.filter((t) => t.id !== dropNext.id);
          extraTasks.delete(dropNext.id);
          toast("Wieder geöffnet. Die nächste Aufgabe wurde entfernt.");
        }
      }
      render();
      return;
    }
    if (repeating) {
      // Erst die nächste Aufgabe anlegen; klappt das nicht, bleibt die alte unverändert offen.
      const due = nextRepeatDate(task.due_date, task.repeat_unit, task.repeat_every, iso(startOfToday()));
      const ins = await sb.from("tasks").insert({
        title: task.title, details: task.details, area_id: task.area_id, resource_id: task.resource_id, project_id: task.project_id,
        priority: task.priority, due_date: due, repeat_unit: task.repeat_unit, repeat_every: task.repeat_every,
      }).select(TASK_COLS).single();
      if (ins.error) throw ins.error;
      created = ins.data;
    }
    // Die erledigte Aufgabe verliert die Wiederholung; sie lebt in der neuen weiter.
    const patch = repeating ? { status: next, repeat_unit: null, repeat_every: null, next_task_id: created.id } : { status: next };
    const { data, error } = await sb.from("tasks").update(patch).eq("id", task.id).select(TASK_COLS).single();
    if (error) {
      if (created) await sb.from("tasks").delete().eq("id", created.id);
      throw error;
    }
    applyTask({ ...data, tag_ids: task.tag_ids ?? [] });
    if (created) { applyTask({ ...created, tag_ids: [] }); toast("Erledigt. Nächste Aufgabe: " + dueLabel(created.due_date)); }
    render();
  } catch (e) {
    applyTask(before);
    render();
    toast("Nicht gespeichert: " + e.message, true);
  }
}

// ---------- Tag-Auswahl (für Aufgaben und Notizen) ----------
// Bestehende Tags antippen = ein/aus. Neuer Tag: Namen tippen, Enter oder Komma. Neue Tags werden erst beim Speichern angelegt.
function tagPicker(initIds, onChange) {
  const sel = new Set(initIds ?? []);
  const fresh = [];
  const box = h("div", { class: "chips", role: "group", "aria-label": "Tags" });
  const input = h("input", {
    type: "text", class: "tag-input", placeholder: "Neuer Tag …", maxlength: 40, autocomplete: "off",
    "aria-label": "Neuen Tag hinzufügen", enterkeyhint: "done",
    onKeydown: (e) => {
      if ((e.key === "Enter" || e.key === ",") && !e.isComposing) { e.preventDefault(); e.stopPropagation(); addFresh(); }
    },
  });

  function addFresh() {
    const name = input.value.replace(/,/g, "").trim().replace(/^#+/, "");
    input.value = "";
    if (!name) return;
    const existing = tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (existing) sel.add(existing.id);
    else if (!fresh.some((f) => f.toLowerCase() === name.toLowerCase())) fresh.push(name);
    paint();
    onChange?.();
  }

  function paint() {
    for (const id of [...sel]) if (!tags.some((t) => t.id === id)) sel.delete(id);
    box.replaceChildren(
      ...tags.map((t) => h("button", {
        type: "button", class: "chip tagchip", "aria-pressed": String(sel.has(t.id)),
        onClick: () => { if (sel.has(t.id)) sel.delete(t.id); else sel.add(t.id); paint(); onChange?.(); },
      }, "#" + t.name)),
      ...fresh.map((n, i) => h("button", {
        type: "button", class: "chip tagchip", "aria-pressed": "true", title: "Neuer Tag, wird beim Speichern angelegt",
        onClick: () => { fresh.splice(i, 1); paint(); onChange?.(); },
      }, "#" + n + " (neu)")),
      input);
  }
  paint();

  return {
    el: box, repaint: paint,
    // Auswahl für das Speichern; ein noch nicht mit Enter bestätigter Text im Feld zählt mit.
    selection: () => {
      addFresh();
      return { ids: [...sel], fresh: [...fresh] };
    },
  };
}

// Eine beschriftete Gruppe in den Formularen.
const fgroup = (label, box) => h("div", { class: "fg" }, h("span", { class: "label" }, label), box);

// Auswahl "Projekt (optional)" für Aufgaben und Notizen. Wählt man ein Projekt, wird dessen Area übernommen.
// Ist eine Area gewählt, zeigt die Liste nur deren Projekte. Ohne Projekte bleibt die Gruppe unsichtbar.
function projectPicker(s, onChange, repaintAll) {
  const sel = h("select", {
    class: "field", "aria-label": "Projekt",
    onChange: () => {
      s.projectId = sel.value || null;
      const p = projectOf(s.projectId);
      if (p) s.areaId = p.area_id;
      repaintAll();
      onChange?.();
    },
  });
  const el = fgroup("Projekt (optional)", sel);
  function paint() {
    if (s.projectId && !projectOf(s.projectId)) s.projectId = null;
    const list = projects.filter((p) => (!p.archived_at || p.id === s.projectId) && (!s.areaId || p.area_id === s.areaId));
    el.hidden = !FEATURES.projects || !projects.length;
    sel.replaceChildren(
      h("option", { value: "" }, "Kein Projekt"),
      ...list.map((p) => h("option", { value: p.id },
        p.name + (s.areaId ? "" : " (" + areaName(p.area_id) + ")") + (p.archived_at ? " · archiviert" : ""))));
    sel.value = s.projectId ?? "";
  }
  paint();
  return { el, paint };
}

// Beim Bearbeiten steht nur die gewählte Area/Ressource da, mit "Ändern" lassen sich alle zeigen.
function collapsePlace(chips, isOpen, expand) {
  const chosen = chips.find((c) => c.getAttribute("aria-pressed") === "true");
  if (isOpen || !chosen) return chips;
  return [chosen, h("button", { type: "button", class: "chip ghost", onClick: expand }, "Ändern")];
}

// ---------- Eingabefelder für Aufgaben (Formular und Bearbeiten-Dialog) ----------
function taskFields(init, { onChange, onSubmit, withDetails = false, compact = false }) {
  let placeOpen = !compact;
  const s = {
    areaId: init.area_id ?? null,
    resourceId: init.resource_id ?? null,
    projectId: init.project_id ?? null,
    due: init.due_date ?? null,
    priority: init.priority ?? 0,
    repUnit: init.repeat_unit ?? null,
    repEvery: init.repeat_every ?? 1,
  };
  const input = h("input", {
    type: "text", class: "text-input", placeholder: "Neue Aufgabe …", value: init.title ?? "",
    maxlength: 500, enterkeyhint: "done", autocomplete: "off", "aria-label": "Aufgabentext",
    onInput: () => onChange?.(),
    onKeydown: (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); onSubmit?.(); } },
  });
  // Details (mehrzeiliger Text) gibt es nur im Bearbeiten-Fenster, damit das schnelle Formular schlank bleibt.
  const details = withDetails ? h("textarea", {
    class: "text-input note-input", rows: 3, maxlength: 5000, placeholder: "Weitere Informationen …", "aria-label": "Details",
    onInput: () => { autosize(details); onChange?.(); },
    onKeydown: (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit?.(); } },
  }) : null;
  if (details) { details.value = init.details ?? ""; requestAnimationFrame(() => autosize(details)); }
  const areaBox = h("div", { class: "chips", role: "group", "aria-label": "Area" });
  const dueBox = h("div", { class: "chips", role: "group", "aria-label": "Fällig" });
  const prioBox = h("div", { class: "chips", role: "group", "aria-label": "Dringlichkeit" });
  const repBox = h("div", { class: "chips", role: "group", "aria-label": "Wiederholen" });

  // Wählt etwas aus und regelt den Fokus: Maus am Mac -> zurück ins Textfeld (dann genügt Enter),
  // Touch -> Tastatur bleibt zu, Tastaturbedienung -> Fokus bleibt auf dem gewählten Button.
  const choose = (apply, box, index) => (e) => {
    apply();
    paint();
    onChange?.();
    if (e.detail === 0) box.children[index]?.focus();
    else if (window.matchMedia("(pointer: fine)").matches) input.focus();
  };

  function paint() {
    if (s.areaId && !areas.some((a) => a.id === s.areaId)) s.areaId = null;
    if (s.resourceId && !resourceOf(s.resourceId)) s.resourceId = null;

    const placeChips = [...areas.map((a, i) => h("button", {
      type: "button", class: "chip" + areaColor(a.id), "aria-pressed": String(s.areaId === a.id),
      onClick: choose(() => { s.areaId = a.id; s.resourceId = null; if (s.projectId && projectOf(s.projectId)?.area_id !== a.id) s.projectId = null; if (compact) placeOpen = false; }, areaBox, i),
    }, a.name)), ...pickableResources(s.resourceId).map((r, j) => h("button", {
      type: "button", class: "chip ac ac-r", "aria-pressed": String(s.resourceId === r.id),
      onClick: choose(() => { s.resourceId = r.id; s.areaId = null; s.projectId = null; if (compact) placeOpen = false; }, areaBox, areas.length + j),
    }, "◆ " + r.name))];
    areaBox.replaceChildren(...collapsePlace(placeChips, placeOpen, () => { placeOpen = true; paint(); }));

    const opts = dueOptions();
    const quick = opts.map((o, i) => h("button", {
      type: "button", class: "chip", "aria-pressed": String(s.due === o.value),
      onClick: choose(() => { s.due = s.due === o.value ? null : o.value; if (!s.due) s.repUnit = null; }, dueBox, i),
    }, o.label));
    const custom = s.due && !opts.some((o) => o.value === s.due);
    const dateInput = h("input", {
      type: "date", value: s.due ?? "", "aria-label": "Datum wählen",
      onChange: (e) => { s.due = e.target.value || null; if (!s.due) s.repUnit = null; paint(); onChange?.(); },
    });
    quick.push(h("label", { class: "chip", "aria-pressed": String(!!custom) },
      custom ? dueLabel(s.due) : "Datum wählen …", dateInput));
    dueBox.replaceChildren(...quick);

    prioBox.replaceChildren(...PRIORITIES.map((p, i) => h("button", {
      type: "button", class: "chip prio-" + p.value, "aria-pressed": String(s.priority === p.value),
      onClick: choose(() => { s.priority = p.value; }, prioBox, i),
    }, p.label)));
    repBox.replaceChildren(
      h("button", { type: "button", class: "chip", "aria-pressed": String(!s.repUnit),
        onClick: choose(() => { s.repUnit = null; }, repBox, 0) }, "Nie"),
      ...REPEAT_UNITS.map((u, i) => h("button", { type: "button", class: "chip", "aria-pressed": String(s.repUnit === u.key),
        onClick: choose(() => { s.repUnit = u.key; if (!s.due) s.due = iso(startOfToday()); }, repBox, i + 1) }, u.label)));
    if (s.repUnit) {
      const u = REPEAT_UNITS.find((x) => x.key === s.repUnit);
      const num = h("input", { type: "number", min: 1, max: 99, value: String(s.repEvery), class: "rep-num", "aria-label": "Wie oft",
        onInput: (e) => { const n = Math.round(Number(e.target.value)); s.repEvery = n >= 1 && n <= 99 ? n : 1; onChange?.(); } });
      repBox.append(h("span", { class: "rep-every" }, "alle ", num, " ", u.every));
    }
    picker?.repaint();
    projPick?.paint();
  }
  const picker = tagPicker(init.tag_ids, onChange);
  const projPick = projectPicker(s, onChange, () => paint());
  paint();

  // Jede Auswahl ist eine Gruppe; im breiten Formular stehen die Gruppen nebeneinander.
  const group = fgroup;
  const el = h("div", { class: "fields" },
    input,
    details ? group("Details (optional, Strg/⌘ + Enter speichert)", details) : null,
    h("div", { class: "fgrid" },
      group(FEATURES.resources ? "Area oder Ressource (Pflicht)" : "Area (Pflicht)", areaBox), projPick.el, group("Fällig", dueBox), group("Wiederholen", repBox), group("Dringlichkeit", prioBox), FEATURES.tags ? group("Tags", picker.el) : null));

  return {
    el, input, repaint: paint,
    isValid: () => input.value.trim() !== "" && !!(s.areaId || s.resourceId),
    values: () => ({
      title: input.value.trim(), area_id: s.areaId, resource_id: s.resourceId, project_id: s.projectId, due_date: s.due, priority: s.priority,
      repeat_unit: s.due ? s.repUnit : null, repeat_every: s.due && s.repUnit ? s.repEvery : null,
      ...(details ? { details: details.value.trim() || null } : {}),
    }),
    tagSel: () => (FEATURES.tags ? picker.selection() : undefined),
  };
}

// Button, der erst beim zweiten Klick wirklich auslöst (Schutz vor Versehen).
function confirmButton(label, armedLabel, action, extraClass = "") {
  let armed = false;
  let timer;
  const btn = h("button", {
    type: "button", class: "btn danger " + extraClass,
    onClick: async () => {
      if (!armed) {
        armed = true;
        btn.textContent = armedLabel;
        btn.classList.add("armed");
        timer = setTimeout(() => { armed = false; btn.textContent = label; btn.classList.remove("armed"); }, 3500);
        return;
      }
      clearTimeout(timer);
      await action();
    },
  }, label);
  return btn;
}

// ---------- Oberfläche ----------
function render() {
  if (!appMounted) return;
  renderTabs();
  renderDash();
  renderTasks();
  renderNotes();
  renderProjects();
  renderAreas();
  renderResources();
  if (isSearching()) runSearch(); // Trefferliste nach Änderungen auffrischen
  linkPainters.forEach((paint) => paint()); // offene Verknüpfungslisten in Dialogen auffrischen
}

function renderTasks() {
  const today = iso(startOfToday());
  ui.taskKpis.replaceChildren(taskKpis());

  // Filterleiste
  const chips = [
    { key: "open", label: "Offen", count: openTasks.length, active: view.type === "open", go: { type: "open" } },
    { key: "today", label: "Heute", count: openCount((t) => t.due_date && t.due_date <= today), active: view.type === "today", go: { type: "today" } },
    ...(view.type === "bucket" ? [{ key: "bucket", label: BUCKETS.find((b) => b[0] === view.bucket)[1], count: visibleTasks().length, active: true, go: view }] : []),
    ...areas.map((a) => ({
      key: a.id, ac: areaColor(a.id), label: a.name, count: openCount((t) => t.area_id === a.id),
      active: view.type === "area" && view.areaId === a.id, go: { type: "area", areaId: a.id },
    })),
    ...pickableResources(null).filter((r) => !r.archived_at).map((r) => ({
      key: r.id, ac: " ac ac-r", label: "◆ " + r.name, count: openCount((t) => t.resource_id === r.id),
      active: view.type === "resource" && view.resourceId === r.id, go: { type: "resource", resourceId: r.id },
    })),
    { key: "done", label: "Erledigt", count: null, active: view.type === "done", go: { type: "done" } },
  ];
  ui.filters.replaceChildren(...chips.map((c) => h("button", {
    type: "button", class: "chip" + (c.ac ?? ""), "aria-pressed": String(c.active),
    onClick: () => { view = c.go; render(); },
  }, c.label, c.count ? h("span", { class: "count" }, String(c.count)) : null)));
  revealActiveChip(ui.filters);

  // Formular nur zeigen, wenn es Areas gibt
  const hasAreas = areas.length > 0;
  ui.newTask.hidden = !hasAreas && !(FEATURES.resources && resources.length);

  // Liste
  const tasks = visibleTasks();
  if (!hasAreas) {
    ui.list.replaceChildren(h("li", { class: "empty" },
      h("p", {}, "Lege zuerst deine erste Area an, zum Beispiel „Beruf“, „Gesundheit“ oder „Haushalt“."),
      h("button", { type: "button", class: "btn primary", onClick: openAreasDialog }, "Areas verwalten")));
    return;
  }
  if (!tasks.length) {
    ui.list.replaceChildren(h("li", { class: "empty" },
      view.type === "done" ? "Noch nichts erledigt." : "Keine offenen Aufgaben. 🎉"));
    return;
  }
  const head = thead(["", "Name", "Zuordnung", "Fällig", "Dringlichkeit", COL_TAGS]);
  // Offene Listen nach Fälligkeit gruppieren (Überfällig, Heute, Diese Woche, …); die Gruppen lassen sich einklappen.
  if (["open", "today", "area", "resource"].includes(view.type)) {
    const rows = [head];
    for (const [key, label] of BUCKETS) {
      const items = tasks.filter((t) => dueBucket(t, today) === key);
      if (!items.length) continue;
      const closed = collapsedGroups.has(key);
      rows.push(h("li", { class: "group-head bk-" + key },
        h("button", {
          type: "button", "aria-expanded": String(!closed),
          onClick: () => { if (closed) collapsedGroups.delete(key); else collapsedGroups.add(key); renderTasks(); },
        }, h("span", { class: "dot" }), label, h("span", { class: "count" }, String(items.length)))));
      if (!closed) rows.push(...items.map(taskRow));
    }
    ui.list.replaceChildren(...rows);
  } else {
    ui.list.replaceChildren(head, ...tasks.map(taskRow));
  }
}

// Zeigt in einer waagrecht verschiebbaren Pillen-Leiste die gewählte Pille, falls sie außerhalb des sichtbaren Bereichs liegt.
function revealActiveChip(bar) {
  const act = bar.querySelector('[aria-pressed="true"]');
  if (!act || bar.scrollWidth <= bar.clientWidth) return;
  const l = act.offsetLeft, r = l + act.offsetWidth, v = bar.scrollLeft, w = bar.clientWidth;
  if (l < v) bar.scrollLeft = Math.max(0, l - 12);
  else if (r > v + w) bar.scrollLeft = r - w + 40;
}

// Kleines Etikett "▸ Projektname" neben der Area (nichts, wenn kein Projekt zugeordnet ist).
const projectBadge = (id) => (projectName(id) ? h("span", { class: "badge project", title: "Projekt" }, "▸ " + projectName(id)) : null);

// Tag-Etikett in Listen: Antippen sucht nach allem mit diesem Tag. Es ist ein span (kein button), weil es in einem button steht.
function tagBadge(label) {
  const go = (e) => { e.stopPropagation(); e.preventDefault(); searchByTag(label.replace(/^#/, "")); };
  return h("span", {
    class: "badge tag", role: "button", tabindex: "0", title: "Alles mit diesem Tag zeigen",
    onClick: go, onKeydown: (e) => { if (e.key === "Enter" || e.key === " ") go(e); },
  }, label);
}

function searchByTag(name) {
  ui.search.input.value = "#" + name;
  runSearch();
  window.scrollTo({ top: 0 });
}

// Kopfzeile der Tabelle (nur auf breiten Bildschirmen sichtbar).
function thead(cols) {
  return h("li", { class: "thead", "aria-hidden": "true" }, ...cols.map((c) => h("span", {}, c)));
}

// Eine Tabellenzeile: Häkchen, Name, dann Zellen (Area, Fällig, Dringlichkeit, Tags).
// Auf dem Handy stehen die Zellen unter dem Namen, auf breiten Bildschirmen jede in ihrer Spalte.
function taskRow(task) {
  const overdue = task.status === "open" && task.due_date && task.due_date < iso(startOfToday());
  const tagNodes = (FEATURES.tags ? (task.tag_ids ?? []) : []).map((id) => tagBadge(tagLabel(id)));
  if ((task.note_ids ?? []).length) tagNodes.push(h("span", { class: "badge", title: "Verknüpfte Notizen" }, "🔗 " + task.note_ids.length));
  if (task.details) tagNodes.push(h("span", { class: "badge", title: "Hat Details" }, "📝"));
  if (task.repeat_unit) tagNodes.push(h("span", { class: "badge", title: "Wiederholt sich" }, "🔁 " + repeatLabel(task)));

  return h("li", { class: `row task prio-${task.priority}` + placeColor(task) + (task.status === "done" ? " done" : "") },
    h("button", {
      type: "button", class: "check", "aria-pressed": String(task.status === "done"),
      "aria-label": task.status === "done" ? "Wieder öffnen" : "Erledigt",
      onClick: () => toggleDone(task),
    }, CHECK_SVG()),
    h("button", { type: "button", class: "name", onClick: () => openEditDialog(task) },
      h("span", { class: "title" }, task.title),
      task.details ? h("span", { class: "excerpt" }, task.details.replace(/\s+/g, " ").slice(0, 160)) : null),
    h("div", { class: "cells" },
      h("span", { class: "cell area" }, placeBadge(task), projectBadge(task.project_id)),
      h("span", { class: "cell due" }, task.due_date
        ? h("span", { class: "badge" + (overdue ? " overdue" : "") }, (overdue ? "Überfällig · " : "") + dueLabel(task.due_date)) : null),
      h("span", { class: "cell prio" }, task.priority > 0
        ? h("span", { class: "badge prio-" + task.priority }, PRIORITIES[task.priority].label) : null),
      h("span", { class: "cell tags" }, ...tagNodes)));
}

// ---------- Verknüpfungen Notiz <-> Aufgabe ----------
// Aufgaben, die nicht zu den geladenen gehören (z. B. sehr alte erledigte), werden nur für Verknüpfungen zwischengespeichert.
const extraTasks = new Map();
// Offene Verknüpfungslisten in Dialogen; sie werden bei jeder Änderung neu gezeichnet.
const linkPainters = new Set();

const taskById = (id) => openTasks.find((t) => t.id === id) ?? doneTasks.find((t) => t.id === id) ?? extraTasks.get(id);
const noteById = (id) => notes.find((n) => n.id === id);
const taskSub = (t) => placeName(t) + (t.status === "done" ? " · erledigt" : t.due_date ? " · " + dueLabel(t.due_date) : "");

async function ensureTasks(ids) {
  const missing = ids.filter((id) => !taskById(id));
  if (!missing.length) return;
  const { data } = await sb.from("tasks").select(TASK_SEL).in("id", missing);
  for (const r of data ?? []) extraTasks.set(r.id, normTask(r));
}

// Hält beide Seiten im Zustand gleich (Notiz kennt ihre Aufgaben, Aufgabe ihre Notizen).
function setLinks(noteId, taskId, on) {
  const n = noteById(noteId);
  const t = taskById(taskId);
  const upd = (list, id) => (on ? [...new Set([...(list ?? []), id])] : (list ?? []).filter((x) => x !== id));
  if (n) n.task_ids = upd(n.task_ids, taskId);
  if (t) t.note_ids = upd(t.note_ids, noteId);
}

async function linkNoteTask(noteId, taskId) {
  await ensureTasks([taskId]);
  const { error } = await sb.from("note_tasks").insert({ note_id: noteId, task_id: taskId });
  if (error && error.code !== "23505") throw error; // 23505 = gab es schon
  setLinks(noteId, taskId, true);
  render();
}

async function unlinkNoteTask(noteId, taskId) {
  const { error } = await sb.from("note_tasks").delete().eq("note_id", noteId).eq("task_id", taskId);
  if (error) throw error;
  setLinks(noteId, taskId, false);
  render();
}

// Liste der Verknüpfungen für einen Dialog: antippen öffnet den Eintrag, "×" löst die Verknüpfung.
function linkSection(label, { getItems, addLabel, pick, remove, open }) {
  const box = h("div", { class: "links" });
  function paint() {
    box.replaceChildren(
      h("span", { class: "label" }, label),
      ...getItems().map((it) => h("div", { class: "link-row" },
        h("button", { type: "button", class: "link-open", onClick: () => open(it.id) },
          h("span", { class: "title" }, it.title), it.sub ? h("span", { class: "hint" }, it.sub) : null),
        h("button", {
          type: "button", class: "btn small", "aria-label": "Verknüpfung lösen", title: "Verknüpfung lösen",
          onClick: async () => { try { await remove(it.id); } catch (e) { toast("Nicht gelöst: " + e.message, true); } paint(); },
        }, "×"))),
      h("button", { type: "button", class: "btn small", onClick: pick }, addLabel));
  }
  linkPainters.add(paint);
  paint();
  return { el: box, paint, dispose: () => linkPainters.delete(paint) };
}

// Auswahl-Fenster: zeigt zuerst die zuletzt geänderten Einträge, ab zwei Zeichen die Suche (Wortstamm und Wortteil).
function openLinkPicker({ kind, exclude, onPick }) {
  const dlg = h("dialog");
  let timer;
  let seq = 0;
  const list = h("ul", { class: "list" });
  const input = h("input", {
    type: "search", class: "text-input", autocomplete: "off", "aria-label": "Suchen",
    placeholder: kind === "task" ? "Aufgabe suchen …" : "Notiz suchen …",
    onInput: () => { clearTimeout(timer); timer = setTimeout(refresh, 250); },
  });

  const local = () => (kind === "task"
    ? [...openTasks].sort(compareOpen).concat(doneTasks).map((t) => ({ id: t.id, title: t.title, sub: taskSub(t) }))
    : notes.map((n) => ({ id: n.id, title: noteTexts(n.body).title || "(leer)", sub: placeName(n) })));

  async function refresh() {
    const q = input.value.trim();
    const mine = ++seq;
    let items;
    if (q.length >= 2) {
      const { data, error } = await sb.rpc("search_all", { q });
      if (mine !== seq) return;
      items = error ? [] : data.filter((r) => r.kind === kind).map((r) => ({
        id: r.id, title: kind === "task" ? r.head : noteTexts(r.head).title || "(leer)", sub: placeName(r),
      }));
    } else {
      items = local();
    }
    const taken = exclude();
    items = items.filter((it) => !taken.includes(it.id)).slice(0, 40);
    list.replaceChildren(...(items.length
      ? items.map((it) => h("li", { class: "note" },
        h("button", {
          type: "button", class: "body",
          onClick: async () => {
            try { await onPick(it.id); dlg.close(); } catch (e) { toast("Nicht verknüpft: " + e.message, true); }
          },
        }, h("span", { class: "title" }, it.title), it.sub ? h("span", { class: "excerpt" }, it.sub) : null)))
      : [h("li", { class: "empty" }, q.length >= 2 ? "Keine Treffer." : "Nichts zum Verknüpfen da.")]));
  }

  dlg.append(h("div", { class: "sheet" },
    h("h2", {}, kind === "task" ? "Aufgabe verknüpfen" : "Notiz verknüpfen"),
    input, h("div", { class: "picker-list" }, list),
    h("div", { class: "row-actions" }, h("span"),
      h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Abbrechen"))));
  showDialog(dlg);
  refresh();
}

// ---------- Anhänge und Bilder (privater Speicher bei Supabase) ----------
const ATT_BUCKET = "attachments";
const ATT_MAX = 20 * 1024 * 1024; // 20 MB, dieselbe Grenze wie im Speicher
const ATT_ACCEPT = "image/*,.pdf,.txt,.md,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.mp3,.m4a,.wav,.aac";
const EXT_TYPES = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", heic: "image/heic", heif: "image/heif",
  pdf: "application/pdf", txt: "text/plain", md: "text/markdown", csv: "text/csv",
  doc: "application/msword", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint", pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  mp3: "audio/mpeg", m4a: "audio/x-m4a", wav: "audio/wav", aac: "audio/aac",
};
const ATT_TYPES = new Set([...Object.values(EXT_TYPES), "audio/mp4", "audio/x-wav"]);
const signedUrls = new Map(); // Pfad -> { url, exp }; Links zu privaten Dateien gelten eine Stunde

const fmtSize = (b) => (b < 1024 ? b + " B" : b < 1048576 ? Math.round(b / 1024) + " KB" : (b / 1048576).toFixed(1).replace(".", ",") + " MB");
const typeOf = (file) => file.type || EXT_TYPES[(file.name.split(".").pop() || "").toLowerCase()] || "";
// Dateiname für den Speicher: nur einfache Zeichen
const safeName = (name) => name.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "").slice(-100) || "datei";

// Große Fotos werden vor dem Hochladen verkleinert (längste Seite 1600 Pixel, JPEG). Alles andere bleibt unverändert.
async function prepareFile(file) {
  const type = typeOf(file);
  // Der Dateityp muss an der Datei selbst stehen, sonst sendet der Browser "octet-stream" (z. B. bei .md ohne Typangabe).
  const keep = { blob: file.type === type ? file : new Blob([file], { type }), name: file.name, type };
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(type)) return keep;
  const heic = /heic|heif/.test(type);
  try {
    const bmp = await createImageBitmap(file);
    const longest = Math.max(bmp.width, bmp.height);
    if (longest <= 1600 && file.size <= 1.5 * 1024 * 1024 && !heic) { bmp.close?.(); return keep; }
    const scale = Math.min(1, 1600 / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // Transparenz wird zu Weiß, JPEG kennt keine
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close?.();
    const blob = await new Promise((res) => canvas.toBlob(res, "image/jpeg", 0.85));
    if (!blob || (blob.size >= file.size && !heic && scale === 1)) return keep;
    return { blob, name: file.name.replace(/\.[^.]+$/, "") + ".jpg", type: "image/jpeg" };
  } catch {
    return keep; // Bild nicht lesbar: Original hochladen
  }
}

async function uploadAttachment(noteId, file) {
  if (!ATT_TYPES.has(typeOf(file))) throw new Error(`„${file.name}“: Dateityp nicht erlaubt.`);
  const prep = await prepareFile(file);
  if (prep.blob.size > ATT_MAX) throw new Error(`„${file.name}“ ist größer als 20 MB.`);
  const { data: s } = await sb.auth.getSession();
  const id = crypto.randomUUID();
  const path = `${s.session.user.id}/${noteId}/${id}-${safeName(prep.name)}`;
  const up = await sb.storage.from(ATT_BUCKET).upload(path, prep.blob, { contentType: prep.type, upsert: false });
  if (up.error) throw up.error;
  const { data, error } = await sb.from("attachments")
    .insert({ id, note_id: noteId, file_name: prep.name, mime_type: prep.type, size_bytes: prep.blob.size, storage_path: path })
    .select("id, file_name, mime_type, size_bytes, storage_path").single();
  if (error) { await sb.storage.from(ATT_BUCKET).remove([path]); throw error; } // keine Datei ohne Eintrag zurücklassen
  const n = noteById(noteId);
  if (n) n.files = [...(n.files ?? []), data];
  render();
  return data;
}

async function removeAttachment(noteId, f) {
  const { error } = await sb.from("attachments").delete().eq("id", f.id);
  if (error) throw error;
  const n = noteById(noteId);
  if (n) n.files = (n.files ?? []).filter((x) => x.id !== f.id);
  signedUrls.delete(f.storage_path);
  render();
  const r = await sb.storage.from(ATT_BUCKET).remove([f.storage_path]);
  if (r.error) toast("Anhang entfernt, die Datei im Speicher aber nicht: " + r.error.message, true);
}

// Holt zeitlich begrenzte Links für private Dateien. Gibt true zurück, wenn neue Links dazugekommen sind.
async function ensureUrls(paths) {
  const now = Date.now();
  const need = paths.filter((p) => !((signedUrls.get(p)?.exp ?? 0) > now + 300000));
  if (!need.length) return false;
  const { data, error } = await sb.storage.from(ATT_BUCKET).createSignedUrls(need, 3600);
  if (error || !data) return false;
  for (const r of data) if (r.signedUrl) signedUrls.set(r.path, { url: r.signedUrl, exp: now + 3600000 });
  return true;
}

// Abschnitt "Anhänge" im Notizdialog: Vorschaubilder, Dateiliste, Hinzufügen per Knopf oder Ziehen.
function attachmentSection(noteId) {
  const box = h("div", { class: "attach" });
  let busy = false;
  const input = h("input", {
    type: "file", multiple: true, accept: ATT_ACCEPT, hidden: true,
    onChange: (e) => { const files = [...e.target.files]; e.target.value = ""; addFiles(files); },
  });

  async function addFiles(files) {
    if (!files.length || busy) return;
    busy = true; paint();
    for (const f of files) {
      try { await uploadAttachment(noteId, f); } catch (e) { toast("Nicht hochgeladen: " + e.message, true); }
    }
    busy = false; paint();
  }

  function paint() {
    const files = noteById(noteId)?.files ?? [];
    const urlOf = (f) => signedUrls.get(f.storage_path)?.url;
    const del = (f) => confirmButton("×", "Sicher?", () => removeAttachment(noteId, f).catch((e) => toast("Nicht gelöscht: " + e.message, true)), "small");
    const images = files.filter((f) => f.mime_type.startsWith("image/"));
    const others = files.filter((f) => !f.mime_type.startsWith("image/"));
    box.replaceChildren(...[
      h("span", { class: "label" }, "Anhänge"),
      images.length ? h("div", { class: "thumbs" }, ...images.map((f) => h("div", { class: "thumb" },
        urlOf(f)
          ? h("a", { href: urlOf(f), target: "_blank", rel: "noopener noreferrer", title: f.file_name + " (" + fmtSize(f.size_bytes) + ")" },
            h("img", { src: urlOf(f), alt: f.file_name, loading: "lazy" }))
          : h("div", { class: "thumb-ph" }),
        del(f)))) : null,
      ...others.map((f) => h("div", { class: "file-row" },
        h("span", { class: "file-ico", "aria-hidden": "true" }, "📎"),
        urlOf(f) ? h("a", { class: "file-name", href: urlOf(f), target: "_blank", rel: "noopener noreferrer" }, f.file_name) : h("span", { class: "file-name" }, f.file_name),
        h("span", { class: "hint" }, fmtSize(f.size_bytes)),
        del(f))),
      h("div", { class: "attach-actions" },
        h("button", { type: "button", class: "btn small", disabled: busy, onClick: () => input.click() }, busy ? "Lädt hoch …" : "+ Datei hinzufügen"),
        h("span", { class: "hint" }, "Fotos werden verkleinert · höchstens 20 MB je Datei · auch per Ziehen")),
      input,
    ].filter(Boolean));
    ensureUrls(files.map((f) => f.storage_path)).then((changed) => { if (changed) paint(); });
  }

  box.addEventListener("dragover", (e) => { e.preventDefault(); box.classList.add("drag"); });
  box.addEventListener("dragleave", () => box.classList.remove("drag"));
  box.addEventListener("drop", (e) => { e.preventDefault(); box.classList.remove("drag"); addFiles([...e.dataTransfer.files]); });

  linkPainters.add(paint);
  paint();
  return { el: box, paint, dispose: () => linkPainters.delete(paint) };
}

// ---------- Dialog: Aufgabe bearbeiten ----------
function openEditDialog(task) {
  const dlg = h("dialog");
  const fields = taskFields(task, { onChange: updateSave, onSubmit: save, withDetails: true, compact: true });
  const saveBtn = h("button", { type: "submit", class: "btn primary" }, "Speichern");
  function updateSave() { saveBtn.disabled = !fields.isValid(); }

  async function save() {
    if (!fields.isValid()) return;
    saveBtn.disabled = true;
    try {
      await updateTask(task.id, fields.values(), fields.tagSel());
      dlg.close();
    } catch (e) {
      toast("Nicht gespeichert: " + e.message, true);
      updateSave();
    }
  }

  const del = confirmButton("Löschen", "Wirklich löschen?", async () => {
    try { await deleteTask(task.id); dlg.close(); } catch (e) { toast("Nicht gelöscht: " + e.message, true); }
  });

  // Abhaken direkt hier: erst die Änderungen im Fenster speichern (auch eine neu eingestellte Wiederholung zählt), dann erledigen.
  const isDone = task.status === "done";
  const doneBtn = h("button", { type: "button", class: "btn small " + (isDone ? "" : "primary"),
    onClick: async () => {
      doneBtn.disabled = true;
      try {
        if (fields.isValid()) await updateTask(task.id, fields.values(), fields.tagSel());
        const cur = taskById(task.id) ?? task;
        dlg.close();
        await toggleDone(cur);
      } catch (e) {
        toast("Nicht gespeichert: " + e.message, true);
        doneBtn.disabled = false;
      }
    } }, isDone ? "↩ Wieder öffnen" : "✓ Erledigt");

  const links = linkSection("Verknüpfte Notizen", {
    getItems: () => (taskById(task.id)?.note_ids ?? []).map((id) => {
      const n = noteById(id);
      return { id, title: n ? noteTexts(n.body).title || "(leer)" : "(Notiz nicht geladen)", sub: n ? placeName(n) : "" };
    }),
    addLabel: "+ Notiz verknüpfen",
    pick: () => openLinkPicker({ kind: "note", exclude: () => taskById(task.id)?.note_ids ?? [], onPick: (noteId) => linkNoteTask(noteId, task.id) }),
    remove: (noteId) => unlinkNoteTask(noteId, task.id),
    open: (noteId) => { const n = noteById(noteId); if (n) openNoteDialog(n); },
  });
  dlg.addEventListener("close", links.dispose);

  dlg.append(h("form", { class: "sheet", onSubmit: (e) => { e.preventDefault(); save(); } },
    h("div", { class: "dlg-head" }, h("h2", {}, "Aufgabe bearbeiten"), doneBtn),
    fields.el,
    links.el,
    h("div", { class: "row-actions" }, del,
      h("div", { class: "right" },
        h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Abbrechen"), saveBtn))));
  showDialog(dlg);
  updateSave();
}

// Neue Aufgabe: ein Fenster mit allen Feldern (gleich wie beim Bearbeiten, ohne Löschen und Verknüpfungen).
// Ist gerade eine Area gewählt (Ansicht einer Area), steht sie schon darin.
function openNewTaskDialog() {
  if (needOnline()) return;
  if (!areas.length && !(FEATURES.resources && resources.length)) { openAreasDialog(); return; }
  const dlg = h("dialog");
  const fields = taskFields({ area_id: view.type === "area" ? view.areaId : null, resource_id: view.type === "resource" ? view.resourceId : null }, { onChange: updateSave, onSubmit: save, withDetails: true });
  const saveBtn = h("button", { type: "submit", class: "btn primary" }, "Hinzufügen");
  function updateSave() { saveBtn.disabled = !fields.isValid(); }

  async function save() {
    if (!fields.isValid()) return;
    saveBtn.disabled = true;
    try {
      await createTask(fields.values(), fields.tagSel());
      dlg.close();
      toast("Gespeichert");
    } catch (e) {
      toast("Nicht gespeichert: " + e.message, true);
      updateSave();
    }
  }

  dlg.append(h("form", { class: "sheet", onSubmit: (e) => { e.preventDefault(); save(); } },
    h("h2", {}, "Neue Aufgabe"),
    fields.el,
    h("div", { class: "row-actions" }, h("span"),
      h("div", { class: "right" },
        h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Abbrechen"), saveBtn))));
  showDialog(dlg);
  updateSave();
  fields.input.focus();
}

// ---------- Dialog: Tags verwalten (umbenennen, löschen) ----------
function openTagsDialog() {
  const dlg = h("dialog");
  const body = h("div", { class: "sheet" });
  dlg.append(body);
  // Anzahl der Einträge je Tag (nur geladene Einträge; sehr alte erledigte Aufgaben können fehlen)
  const uses = (id) => [...openTasks, ...doneTasks, ...notes].filter((x) => (x.tag_ids ?? []).includes(id)).length;

  async function rename(tag, input) {
    const name = input.value.trim().replace(/^#+/, "");
    if (!name || name === tag.name) { input.value = tag.name; return; }
    const { error } = await sb.from("tags").update({ name }).eq("id", tag.id);
    if (error) {
      toast(error.code === "23505" ? "Diesen Tag gibt es schon." : "Nicht umbenannt: " + error.message, true);
      input.value = tag.name;
      return;
    }
    tag.name = name;
    sortTags();
    toast("Umbenannt");
    render();
    draw();
  }

  async function remove(tag) {
    const { error } = await sb.from("tags").delete().eq("id", tag.id); // Verknüpfungen verschwinden mit
    if (error) { toast("Nicht gelöscht: " + error.message, true); return; }
    tags = tags.filter((t) => t.id !== tag.id);
    for (const x of [...openTasks, ...doneTasks, ...notes]) x.tag_ids = (x.tag_ids ?? []).filter((id) => id !== tag.id);
    render();
    draw();
  }

  function draw() {
    body.replaceChildren(...[
      h("h2", {}, "Tags verwalten"),
      tagsError ? h("p", { class: "hint" }, "Tags sind noch nicht eingerichtet: " + tagsError) : null,
      !tags.length && !tagsError ? h("p", { class: "hint" }, "Noch keine Tags. Du legst sie beim Schreiben einer Aufgabe oder Notiz an.") : null,
      ...tags.map((t) => {
        const input = h("input", {
          type: "text", class: "field", value: t.name, maxlength: 40, "aria-label": "Name des Tags",
          onChange: () => rename(t, input),
        });
        return h("div", { class: "area-row" }, input,
          h("div", { class: "tools" },
            h("span", { class: "hint uses", title: "Verwendet in so vielen Einträgen" }, uses(t.id) + "×"),
            confirmButton("Löschen", "Sicher?", () => remove(t), "small")));
      }),
      h("p", { class: "hint" }, "Löschen entfernt den Tag nur von den Einträgen, die Einträge selbst bleiben."),
      h("div", { class: "row-actions" }, h("span"),
        h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Fertig")),
    ].filter(Boolean));
  }

  draw();
  showDialog(dlg, { focusDialog: true });
}

// ---------- Dialog: Areas verwalten ----------
function openAreasDialog() {
  const dlg = h("dialog");
  const body = h("div", { class: "sheet" });
  dlg.append(body);

  async function run(fn, failText) {
    try { await fn(); } catch (e) { toast(failText + e.message, true); await load(); }
    draw();
  }

  async function move(index, delta) {
    const order = [...areas];
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    [order[index], order[target]] = [order[target], order[index]];
    await run(async () => {
      const changes = order.map((a, i) => ({ a, i })).filter(({ a, i }) => a.sort_order !== i);
      for (const { a, i } of changes) {
        const { error } = await sb.from("areas").update({ sort_order: i }).eq("id", a.id);
        if (error) throw error;
      }
      await load();
    }, "Reihenfolge nicht gespeichert: ");
  }

  async function rename(area, input) {
    const name = input.value.trim();
    if (!name || name === area.name) { input.value = area.name; return; }
    await run(async () => {
      const { error } = await sb.from("areas").update({ name }).eq("id", area.id);
      if (error) throw error;
      await load();
      toast("Umbenannt");
    }, "Nicht umbenannt: ");
  }

  async function remove(area) {
    const { error } = await sb.from("areas").delete().eq("id", area.id);
    if (error) {
      if (error.code === "23503") toast("Diese Area enthält noch Aufgaben, Notizen oder Projekte (auch erledigte Aufgaben). Verschiebe oder lösche sie zuerst.", true);
      else toast("Nicht gelöscht: " + error.message, true);
      return;
    }
    await load();
    draw();
  }

  function draw() {
    const newName = h("input", { type: "text", class: "field", placeholder: "Neue Area, z. B. Haushalt", maxlength: 80, "aria-label": "Name der neuen Area", autocomplete: "off" });
    const addForm = h("form", {
      class: "area-row",
      onSubmit: (e) => {
        e.preventDefault();
        const name = newName.value.trim();
        if (!name) return;
        const sort_order = areas.reduce((m, a) => Math.max(m, a.sort_order), -1) + 1;
        run(async () => {
          const { error } = await sb.from("areas").insert({ name, sort_order });
          if (error) throw error;
          await load();
        }, "Nicht angelegt: ");
      },
    }, newName, h("button", { type: "submit", class: "btn primary" }, "Anlegen"));

    body.replaceChildren(
      h("h2", {}, "Areas verwalten"),
      ...areas.map((a, i) => {
        const input = h("input", {
          type: "text", class: "field", value: a.name, maxlength: 80, "aria-label": "Name der Area",
          onChange: () => rename(a, input),
        });
        return h("div", { class: "area-row" }, input,
          h("div", { class: "tools" },
            h("button", { type: "button", class: "btn small", "aria-label": "Nach oben", disabled: i === 0, onClick: () => move(i, -1) }, "↑"),
            h("button", { type: "button", class: "btn small", "aria-label": "Nach unten", disabled: i === areas.length - 1, onClick: () => move(i, 1) }, "↓"),
            confirmButton("Löschen", "Sicher?", () => remove(a), "small")));
      }),
      addForm,
      h("div", { class: "row-actions" }, h("span"),
        h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Fertig")));
  }

  draw();
  showDialog(dlg, { focusDialog: true });
}

// focusDialog: Fokus auf den Dialog selbst statt auf das erste Textfeld (verhindert, dass am Handy sofort die Tastatur aufgeht).
function showDialog(dlg, { focusDialog = false } = {}) {
  document.body.append(dlg);
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
  dlg.addEventListener("close", () => dlg.remove());
  if (focusDialog) dlg.tabIndex = -1;
  dlg.showModal();
  if (focusDialog) dlg.focus();
}

// ---------- Notizen ----------

// Ersetzt eine Notiz im lokalen Zustand, zuletzt bearbeitete zuerst.
// Reihenfolge: angeheftete zuerst (zuletzt angeheftete oben), danach nach letzter Bearbeitung.
function compareNotes(a, b) {
  if (!!a.pinned_at !== !!b.pinned_at) return a.pinned_at ? -1 : 1;
  if (a.pinned_at) return a.pinned_at < b.pinned_at ? 1 : -1;
  return a.updated_at < b.updated_at ? 1 : -1;
}

function applyNote(row) {
  const old = notes.find((n) => n.id === row.id);
  if (row.task_ids === undefined) row.task_ids = old?.task_ids ?? [];
  if (row.files === undefined) row.files = old?.files ?? [];
  notes = notes.filter((n) => n.id !== row.id);
  notes.push(row);
  notes.sort(compareNotes);
}

const PIN_PATH = "M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z";
function pinIcon(filled) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(ns, "path");
  p.setAttribute("d", PIN_PATH);
  p.setAttribute("fill", filled ? "currentColor" : "none");
  p.setAttribute("stroke", "currentColor");
  p.setAttribute("stroke-width", "2");
  p.setAttribute("stroke-linecap", "round");
  p.setAttribute("stroke-linejoin", "round");
  svg.append(p);
  return svg;
}

// Anheften / Lösen. Zählt nicht als Bearbeiten (updated_at bleibt, dafür sorgt die Datenbank).
async function togglePin(note) {
  const cur = notes.find((n) => n.id === note.id) ?? note;
  const before = { ...cur };
  const next = cur.pinned_at ? null : new Date().toISOString();
  applyNote({ ...cur, pinned_at: next });
  render();
  const { data, error } = await sb.from("notes").update({ pinned_at: next }).eq("id", cur.id).select(NOTE_COLS).single();
  if (error) {
    applyNote(before);
    render();
    toast("Nicht gespeichert: " + error.message, true);
    return;
  }
  applyNote({ ...data, tag_ids: cur.tag_ids ?? [] });
  render();
}

async function createNote(values, tagSel) {
  const { data, error } = await sb.from("notes").insert(values).select(NOTE_COLS).single();
  if (error) throw error;
  let ids = [];
  try {
    if (tagSel) { ids = await resolveTags(tagSel); await syncTags("note", data.id, ids, []); }
  } catch (e) {
    applyNote({ ...data, tag_ids: [] }); render();
    throw new Error("Notiz gespeichert, aber Tags nicht: " + e.message);
  }
  applyNote({ ...data, tag_ids: ids });
  render();
  return data; // damit Anhänge nach dem Speichern an die neue Notiz gehängt werden können
}

async function updateNote(id, patch, tagSel) {
  const old = notes.find((n) => n.id === id);
  const { data, error } = await sb.from("notes").update(patch).eq("id", id).select(NOTE_COLS).single();
  if (error) throw error;
  let ids = old?.tag_ids ?? [];
  if (tagSel) {
    try {
      const wanted = await resolveTags(tagSel);
      await syncTags("note", id, wanted, ids);
      ids = wanted;
    } catch (e) {
      applyNote({ ...data, tag_ids: ids }); render();
      throw new Error("Änderung gespeichert, aber Tags nicht: " + e.message);
    }
  }
  applyNote({ ...data, tag_ids: ids });
  render();
}

async function deleteNote(id) {
  const paths = (notes.find((n) => n.id === id)?.files ?? []).map((f) => f.storage_path);
  const { error } = await sb.from("notes").delete().eq("id", id); // Anhang-Zeilen verschwinden mit der Notiz
  if (error) throw error;
  notes = notes.filter((n) => n.id !== id);
  for (const t of [...openTasks, ...doneTasks, ...extraTasks.values()]) t.note_ids = (t.note_ids ?? []).filter((x) => x !== id);
  render();
  // Die Dateien selbst liegen im Speicher und müssen dort extra gelöscht werden.
  if (paths.length) {
    paths.forEach((p) => signedUrls.delete(p));
    const r = await sb.storage.from(ATT_BUCKET).remove(paths);
    if (r.error) toast("Notiz gelöscht, die Dateien im Speicher aber nicht: " + r.error.message, true);
  }
}

// Liste: erste Zeile = Überschrift, Rest = Auszug. Markdown-Zeichen werden dafür entfernt.
const plainLine = (l) => l.replace(/^\s*(#{1,3}\s+|[-*]\s+|\d+\.\s+)/, "").replace(/\*\*|\*/g, "").trim();
// Notizen in Ressourcen (zum Beispiel Rezepte) leben nur in ihrer Ressource, nicht im Reiter "Notizen".
const areaNotes = () => notes.filter((x) => !x.resource_id);

function noteTexts(body) {
  const lines = body.split("\n").map(plainLine).filter(Boolean);
  return { title: (lines[0] ?? "").slice(0, 120), excerpt: lines.slice(1).join(" · ").slice(0, 160) };
}

function shortWhen(ts) {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" }).format(d);
  }
  const sameYear = d.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", year: sameYear ? undefined : "numeric" }).format(d);
}

// --- Formatierung: eigener, sicherer Anzeiger für das kleine Markdown (kein HTML aus dem Text) ---
function inlineNodes(text) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|\*([^*\s][^*]*)\*|(https?:\/\/[^\s<]+)/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      out.push(h("strong", {}, m[1]));
    } else if (m[2] !== undefined) {
      out.push(h("em", {}, m[2]));
    } else {
      const trail = (m[3].match(/[.,;:!?)\]]+$/) || [""])[0];
      const url = m[3].slice(0, m[3].length - trail.length);
      out.push(h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, url));
      if (trail) out.push(trail);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function renderMarkdown(text) {
  const box = h("div", { class: "md" });
  let list = null; // { kind, el }
  let para = [];
  const flushPara = () => {
    if (!para.length) return;
    const p = h("p", {});
    para.forEach((line, i) => {
      if (i) p.append(h("br"));
      p.append(...inlineNodes(line));
    });
    box.append(p);
    para = [];
  };
  const addItem = (kind, content) => {
    flushPara();
    if (!list || list.kind !== kind) {
      list = { kind, el: h(kind) };
      box.append(list.el);
    }
    list.el.append(h("li", {}, ...inlineNodes(content)));
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    let m;
    if (!line.trim()) { flushPara(); list = null; continue; }
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      flushPara(); list = null;
      box.append(h("h" + (m[1].length + 2), {}, ...inlineNodes(m[2])));
    } else if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
      addItem("ul", m[1]);
    } else if ((m = line.match(/^\s*\d+\.\s+(.*)$/))) {
      addItem("ol", m[1]);
    } else {
      list = null;
      para.push(line);
    }
  }
  flushPara();
  return box;
}

// --- Schreibhilfen für das Textfeld ---
function wrapSelection(ta, mark) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const sel = value.slice(s, e) || "Text";
  ta.value = value.slice(0, s) + mark + sel + mark + value.slice(e);
  ta.selectionStart = s + mark.length;
  ta.selectionEnd = s + mark.length + sel.length;
  ta.focus();
  ta.dispatchEvent(new Event("input"));
}

function formatLines(ta, kind) {
  const spec = {
    bullet: { re: /^[-*]\s+/, make: () => "- " },
    number: { re: /^\d+\.\s+/, make: (i) => `${i + 1}. ` },
    heading: { re: /^#{1,3}\s+/, make: () => "# " },
  }[kind];
  const strip = (l) => l.replace(/^([-*]\s+|\d+\.\s+|#{1,3}\s+)/, "");
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const from = value.lastIndexOf("\n", s - 1) + 1;
  let to = value.indexOf("\n", e);
  if (to === -1) to = value.length;
  const lines = value.slice(from, to).split("\n");
  const allHave = lines.every((l) => spec.re.test(l));
  const out = lines.map((l, i) => (allHave ? strip(l) : spec.make(i) + strip(l))).join("\n");
  ta.value = value.slice(0, from) + out + value.slice(to);
  if (s === e) {
    // Nichts markiert: Cursor ans Ende der Zeile, damit man direkt weiterschreiben kann.
    ta.selectionStart = ta.selectionEnd = from + out.length;
  } else {
    ta.selectionStart = from;
    ta.selectionEnd = from + out.length;
  }
  ta.focus();
  ta.dispatchEvent(new Event("input"));
}

// Enter in einer Liste: nächster Punkt; Enter in leerem Punkt beendet die Liste.
function continueList(e, ta) {
  if (e.key !== "Enter" || e.isComposing || e.shiftKey || e.metaKey || e.ctrlKey) return;
  const { selectionStart: s, selectionEnd: en, value } = ta;
  if (s !== en) return;
  const lineStart = value.lastIndexOf("\n", s - 1) + 1;
  const m = value.slice(lineStart, s).match(/^(\s*)([-*]|(\d+)\.)\s+(.*)$/);
  if (!m) return;
  e.preventDefault();
  if (!m[4].trim()) {
    ta.value = value.slice(0, lineStart) + value.slice(s);
    ta.selectionStart = ta.selectionEnd = lineStart;
  } else {
    const ins = "\n" + m[1] + (m[3] ? `${Number(m[3]) + 1}. ` : `${m[2]} `);
    ta.value = value.slice(0, s) + ins + value.slice(s);
    ta.selectionStart = ta.selectionEnd = s + ins.length;
  }
  ta.dispatchEvent(new Event("input"));
}

const autosize = (ta, max = 420) => {
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight + 2, max) + "px";
};

function noteToolbar(ta) {
  const btn = (label, aria, fn, cls = "") => h("button", {
    type: "button", class: "btn small tool " + cls, "aria-label": aria, title: aria,
    onMousedown: (e) => e.preventDefault(), // Auswahl im Textfeld bleibt erhalten
    onClick: fn,
  }, label);
  return h("div", { class: "toolbar", role: "toolbar", "aria-label": "Formatierung" },
    btn("B", "Fett", () => wrapSelection(ta, "**"), "bold"),
    btn("I", "Kursiv", () => wrapSelection(ta, "*"), "italic"),
    btn("H", "Überschrift", () => formatLines(ta, "heading")),
    btn("• Liste", "Aufzählung", () => formatLines(ta, "bullet")),
    btn("1. Liste", "Nummerierte Liste", () => formatLines(ta, "number")));
}

// Eingabefelder für eine Notiz: Werkzeugleiste, Textfeld, Area (Pflicht)
function noteFields(init, { onChange, onSubmit, rows = 4, compact = false }) {
  let placeOpen = !compact;
  const s = { areaId: init.area_id ?? null, projectId: init.project_id ?? null, resourceId: init.resource_id ?? null };
  const ta = h("textarea", {
    class: "text-input note-input", rows, placeholder: "Notiz …", maxlength: 20000, "aria-label": "Notiztext",
    onInput: () => { autosize(ta); onChange?.(); },
    onKeydown: (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onSubmit?.(); return; }
      continueList(e, ta);
    },
  });
  ta.value = init.body ?? "";
  const toolbar = noteToolbar(ta);
  const areaBox = h("div", { class: "chips", role: "group", "aria-label": "Area" });

  function paint() {
    if (s.areaId && !areas.some((a) => a.id === s.areaId)) s.areaId = null;
    if (s.resourceId && !resourceOf(s.resourceId)) s.resourceId = null;
    const pick = (apply, i) => (e) => {
      apply();
      paint();
      onChange?.();
      if (e.detail === 0) areaBox.children[i]?.focus();
      else if (window.matchMedia("(pointer: fine)").matches) ta.focus();
    };
    const placeChips = [...areas.map((a, i) => h("button", {
      type: "button", class: "chip" + areaColor(a.id), "aria-pressed": String(s.areaId === a.id),
      onClick: pick(() => { s.areaId = a.id; s.resourceId = null; if (s.projectId && projectOf(s.projectId)?.area_id !== a.id) s.projectId = null; if (compact) placeOpen = false; }, i),
    }, a.name)), ...pickableResources(s.resourceId).map((r, j) => h("button", {
      type: "button", class: "chip ac ac-r", "aria-pressed": String(s.resourceId === r.id),
      onClick: pick(() => { s.resourceId = r.id; s.areaId = null; s.projectId = null; if (compact) placeOpen = false; }, areas.length + j),
    }, "◆ " + r.name))];
    areaBox.replaceChildren(...collapsePlace(placeChips, placeOpen, () => { placeOpen = true; paint(); }));
    picker?.repaint();
    projPick?.paint();
  }
  const picker = tagPicker(init.tag_ids, onChange);
  const projPick = projectPicker(s, onChange, () => paint());
  paint();
  requestAnimationFrame(() => autosize(ta));

  return {
    el: h("div", { class: "fields" }, toolbar, ta,
      h("div", { class: "fgrid" },
        fgroup(FEATURES.resources ? "Area oder Ressource (Pflicht)" : "Area (Pflicht)", areaBox), projPick.el,
        FEATURES.tags ? fgroup("Tags", picker.el) : null)),
    toolbar, textarea: ta, repaint: paint,
    isValid: () => ta.value.trim() !== "" && !!(s.areaId || s.resourceId),
    values: () => ({ body: ta.value.trim(), area_id: s.areaId, project_id: s.projectId, resource_id: s.resourceId }),
    tagSel: () => (FEATURES.tags ? picker.selection() : undefined),
  };
}

function noteRow(note) {
  const { title, excerpt } = noteTexts(note.body);
  const pinned = !!note.pinned_at;
  const tagNodes = (FEATURES.tags ? (note.tag_ids ?? []) : []).map((id) => tagBadge(tagLabel(id)));
  if ((note.task_ids ?? []).length) tagNodes.push(h("span", { class: "badge", title: "Verknüpfte Aufgaben" }, "🔗 " + note.task_ids.length));
  if ((note.files ?? []).length) tagNodes.push(h("span", { class: "badge", title: "Anhänge" }, "📎 " + note.files.length));

  return h("li", { class: "row note-row" + placeColor(note) + (pinned ? " pinned" : "") },
    h("button", {
      type: "button", class: "pin", "aria-pressed": String(pinned),
      "aria-label": pinned ? "Lösen" : "Anheften", title: pinned ? "Lösen" : "Anheften",
      onClick: () => togglePin(note),
    }, pinIcon(pinned)),
    h("button", { type: "button", class: "name", onClick: () => openNoteDialog(note) },
      h("span", { class: "title" }, title || "(leer)"),
      excerpt ? h("span", { class: "excerpt" }, excerpt) : null),
    h("div", { class: "cells" },
      h("span", { class: "cell area" }, placeBadge(note), projectBadge(note.project_id)),
      h("span", { class: "cell tags" }, ...tagNodes),
      h("span", { class: "cell when" }, shortWhen(note.updated_at))));
}

function openNoteDialog(note) {
  const dlg = h("dialog");
  const fields = noteFields(note, { onChange: updateSave, onSubmit: save, rows: 10, compact: true });
  const preview = h("div", { class: "card preview", hidden: true });
  const saveBtn = h("button", { type: "submit", class: "btn primary" }, "Speichern");
  let mode = "write";
  const seg = h("div", { class: "seg", role: "tablist" });
  // Anheften wirkt sofort, unabhängig von "Speichern".
  const pinBtn = h("button", { type: "button", class: "btn small", onClick: async () => { await togglePin(note); paintPin(); } });
  function paintPin() {
    const on = !!notes.find((n) => n.id === note.id)?.pinned_at;
    pinBtn.setAttribute("aria-pressed", String(on));
    pinBtn.replaceChildren(pinIcon(on), on ? " Angeheftet" : " Anheften");
  }
  paintPin();

  function updateSave() { saveBtn.disabled = !fields.isValid(); }
  function paintMode() {
    seg.replaceChildren(...[["write", "Schreiben"], ["preview", "Vorschau"]].map(([key, label]) => h("button", {
      type: "button", role: "tab", class: "seg-btn", "aria-selected": String(mode === key),
      onClick: () => {
        mode = key;
        if (key === "preview") preview.replaceChildren(renderMarkdown(fields.textarea.value));
        fields.textarea.hidden = fields.toolbar.hidden = key === "preview";
        preview.hidden = key !== "preview";
        paintMode();
      },
    }, label)));
  }
  async function save() {
    if (!fields.isValid()) return;
    saveBtn.disabled = true;
    try {
      await updateNote(note.id, fields.values(), fields.tagSel());
      dlg.close();
    } catch (e) {
      toast("Nicht gespeichert: " + e.message, true);
      updateSave();
    }
  }
  const del = confirmButton("Löschen", "Wirklich löschen?", async () => {
    try { await deleteNote(note.id); dlg.close(); } catch (e) { toast("Nicht gelöscht: " + e.message, true); }
  });

  paintMode();
  // Die Vorschau steht zwischen Werkzeugleiste/Textfeld und den Area-Buttons.
  fields.el.insertBefore(preview, fields.el.querySelector(".fgrid"));
  const links = linkSection("Verknüpfte Aufgaben", {
    getItems: () => (noteById(note.id)?.task_ids ?? []).map((id) => {
      const t = taskById(id);
      return { id, title: t ? t.title : "(Aufgabe wird geladen …)", sub: t ? taskSub(t) : "" };
    }),
    addLabel: "+ Aufgabe verknüpfen",
    pick: () => openLinkPicker({ kind: "task", exclude: () => noteById(note.id)?.task_ids ?? [], onPick: (taskId) => linkNoteTask(note.id, taskId) }),
    remove: (taskId) => unlinkNoteTask(note.id, taskId),
    open: (taskId) => { const t = taskById(taskId); if (t) openEditDialog(t); },
  });
  dlg.addEventListener("close", links.dispose);
  const att = attachmentSection(note.id);
  dlg.addEventListener("close", att.dispose);
  // Verknüpfte Aufgaben, die nicht geladen sind (z. B. sehr alte erledigte), nachladen und dann neu zeichnen.
  ensureTasks(noteById(note.id)?.task_ids ?? []).then(() => links.paint());

  dlg.append(h("form", { class: "sheet", onSubmit: (e) => { e.preventDefault(); save(); } },
    h("div", { class: "dlg-head" }, h("h2", {}, "Notiz"),
      h("div", { class: "right" },
        isRecipe(note) ? h("button", { type: "button", class: "btn small primary", onClick: () => openCookMode(fields.textarea.value) }, "🍳 Kochmodus") : null,
        pinBtn)), seg, fields.el, links.el, att.el,
    h("div", { class: "row-actions" }, del,
      h("div", { class: "right" },
        h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Abbrechen"), saveBtn))));
  showDialog(dlg, { focusDialog: true });
  updateSave();
  autosize(fields.textarea);
}

// ---------- Mitteilungen (Morgen-Übersicht um 07:30 per Web-Push) ----------
const VAPID_PUBLIC_KEY = "BBRgjsCxfMwGBCdfoU0puTZVmdNMzypvlq6wO5Sw0iY31UQ1ad3V5h5OY7KfTXpV5aaKmsWVT9sjpkygQdxIsGE";
const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const b64ToBytes = (b64) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(b64.length / 4) * 4, "=")), (c) => c.charCodeAt(0));

async function currentPushSub() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}
async function enablePush() {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error("Mitteilungen sind für diese App nicht erlaubt. Das lässt sich in den iPhone-Einstellungen unter Mitteilungen ändern.");
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(VAPID_PUBLIC_KEY) });
  const j = sub.toJSON();
  const { error } = await sb.from("push_subscriptions").upsert(
    { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: navigator.userAgent.slice(0, 200) }, { onConflict: "endpoint" });
  if (error) throw error;
}
async function disablePush() {
  const sub = await currentPushSub();
  if (!sub) return;
  await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
  await sub.unsubscribe();
}
async function sendTestPush() {
  const { data, error } = await sb.functions.invoke("daily-digest", { body: { test: true } });
  if (error) throw error;
  return data;
}

function openPushDialog() {
  const dlg = h("dialog");
  const status = h("p", { class: "push-status" });
  const actions = h("div", { class: "push-actions" });
  const note = h("p", { class: "hint" });
  async function paint() {
    actions.replaceChildren();
    note.textContent = "";
    if (!pushSupported()) {
      status.textContent = "Dieses Gerät kann hier keine Mitteilungen empfangen.";
      note.textContent = "Auf dem iPhone: Die App zuerst über „Teilen“ → „Zum Home-Bildschirm“ ablegen und von dort öffnen. Dafür braucht es iOS 16.4 oder neuer.";
      return;
    }
    const sub = await currentPushSub();
    const on = !!sub && Notification.permission === "granted";
    status.textContent = on ? "Eingeschaltet: Jeden Morgen um 07:30 Uhr kommt eine Übersicht." : "Ausgeschaltet.";
    note.textContent = "Du bekommst die Aufgaben, die heute fällig oder überfällig sind. Ist nichts fällig, kommt keine Mitteilung.";
    if (on) {
      actions.append(
        h("button", { type: "button", class: "btn primary", onClick: () => run(async () => { const r = await sendTestPush(); toast(r.sent ? "Testmitteilung ist unterwegs" : "Keine Mitteilung verschickt (kein Gerät gefunden)"); }) }, "Testmitteilung senden"),
        h("button", { type: "button", class: "btn", onClick: () => run(async () => { await disablePush(); toast("Mitteilungen ausgeschaltet"); }) }, "Ausschalten"));
    } else {
      actions.append(h("button", { type: "button", class: "btn primary", onClick: () => run(async () => { await enablePush(); toast("Mitteilungen eingeschaltet"); }) }, "Mitteilungen einschalten"));
    }
  }
  async function run(fn) {
    actions.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    try { await fn(); } catch (e) { toast(e.message || String(e), true); }
    paint();
  }
  dlg.append(h("div", { class: "sheet" },
    h("h2", {}, "🔔 Mitteilungen"), status, actions, note,
    h("div", { class: "row-actions" }, h("span"), h("div", { class: "right" }, h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Schließen")))));
  showDialog(dlg, { focusDialog: true });
  paint();
}

// ---------- Datensicherung (alles als eine Datei auf dem Gerät ablegen) ----------
const BACKUP_KEY = "lastBackup";
const IS_TOUCH = navigator.maxTouchPoints > 0; // iPhone und iPad; ein Mac meldet 0
function backupAgeDays() {
  let v = null;
  try { v = localStorage.getItem(BACKUP_KEY); } catch { /* ohne Speicher weiter */ }
  return v ? Math.max(0, Math.floor((Date.now() - new Date(v).getTime()) / 86400000)) : null;
}
const ageText = (d) => (d === null ? "Noch nie gesichert." : d === 0 ? "Zuletzt gesichert: heute." : `Zuletzt gesichert: vor ${d} ${d === 1 ? "Tag" : "Tagen"}.`);

// Holt alle Zeilen einer Tabelle (die Datenbank liefert höchstens 1000 pro Abfrage).
async function fetchAllRows(table, cols, order) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    let q = sb.from(table).select(cols);
    if (order) q = q.order(order);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function buildBackup() {
  const spec = [
    ["areas", "*", "id"], ["tasks", TASK_COLS, "id"], ["notes", NOTE_COLS, "id"], ["resources", "*", "id"], ["projects", "*", "id"],
    ["tags", "*", "id"], ["attachments", "*", "id"], ["note_tasks", "*", null], ["task_tags", "*", null], ["note_tags", "*", null],
  ];
  const tables = {}, counts = {};
  for (const [name, cols, order] of spec) { tables[name] = await fetchAllRows(name, cols, order); counts[name] = tables[name].length; }
  const stamp = new Date();
  return { counts, name: `aufgaben-sicherung-${iso(stamp)}.json`,
    json: JSON.stringify({ app: "Aufgaben", app_version: APP_VERSION, created_at: stamp.toISOString(),
      hinweis: "Hochgeladene Dateien und Fotos sind nicht enthalten, nur ihre Namen (Tabelle attachments).", counts, tables }, null, 1) };
}

function openBackupDialog() {
  const dlg = h("dialog");
  const status = h("p", { class: "push-status" }, ageText(backupAgeDays()));
  const actions = h("div", { class: "push-actions" });
  const note = h("p", { class: "hint" }, "Die Sicherung ist eine Datei mit allen Areas, Aufgaben (auch erledigten), Notizen, Ressourcen und Verknüpfungen. Hochgeladene Fotos und Dateien sind nicht dabei, nur ihre Namen. Die Datei enthält private Daten: nur bei dir aufbewahren, nie in ein öffentliches Verzeichnis legen.");
  let result = null;

  async function save() {
    const file = new File([result.json], result.name, { type: "application/json" });
    if (IS_TOUCH && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); } catch (e) { if (e.name === "AbortError") return false; throw e; }
    } else {
      const url = URL.createObjectURL(file);
      const a = h("a", { href: url, download: result.name });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    try { localStorage.setItem(BACKUP_KEY, new Date().toISOString()); } catch { /* ohne Speicher weiter */ }
    status.textContent = ageText(0);
    renderDash();
    return true;
  }
  const countsText = (c) => `${c.tasks} ${c.tasks === 1 ? "Aufgabe" : "Aufgaben"}, ${c.notes} ${c.notes === 1 ? "Notiz" : "Notizen"}, ${c.areas} ${c.areas === 1 ? "Area" : "Areas"}, ${c.resources} ${c.resources === 1 ? "Ressource" : "Ressourcen"}`;

  async function create(btn) {
    btn.disabled = true; btn.textContent = "Sichere …";
    try {
      result = await buildBackup();
      // Am Mac wird die Datei gleich gespeichert. Auf dem Handy braucht „Teilen“ einen frischen Fingertipp, darum ein zweiter Knopf.
      if (IS_TOUCH) {
        status.textContent = "Bereit: " + countsText(result.counts) + ".";
        actions.replaceChildren(h("button", { type: "button", class: "btn primary", onClick: async (e) => {
          try { if (await save()) toast("Sicherung gespeichert"); } catch (err) { toast("Nicht gespeichert: " + err.message, true); }
        } }, "Datei speichern"));
      } else {
        await save();
        status.textContent = ageText(0) + " (" + countsText(result.counts) + ")";
        toast("Sicherung im Ordner „Downloads“ gespeichert");
        btn.disabled = false; btn.textContent = "Noch einmal sichern";
      }
    } catch (e) {
      toast("Sicherung fehlgeschlagen: " + e.message, true);
      btn.disabled = false; btn.textContent = "Sicherung erstellen";
    }
  }
  const go = h("button", { type: "button", class: "btn primary", onClick: () => create(go) }, "Sicherung erstellen");
  actions.append(go);
  dlg.append(h("div", { class: "sheet" },
    h("h2", {}, "💾 Datensicherung"), status, actions, note,
    h("div", { class: "row-actions" }, h("span"), h("div", { class: "right" }, h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Schließen")))));
  showDialog(dlg, { focusDialog: true });
}

// ---------- Kochmodus (Rezepte: Zutaten und Schritte groß, eins nach dem anderen) ----------
const isRecipe = (note) => !!note.resource_id && /rezept/i.test(resourceOf(note.resource_id)?.name ?? "");

// Zerlegt ein Rezept in Zutaten, Schritte und Hinweise. Erwartet: "## Zutaten" und "## Zubereitung" (oder "Anleitung"),
// Schritte als nummerierte Liste, Zwischenüberschriften mit "###". Ohne Zubereitung zeigt der Kochmodus das ganze Rezept groß.
function parseRecipe(body) {
  const clean = (t) => t.replace(/[*_]+/g, "").trim();
  const intro = [];
  const sections = [];
  let title = "";
  let cur = null;
  for (const raw of body.replace(/\r/g, "").split("\n")) {
    const line = raw.trimEnd();
    let m;
    if (!title && (m = line.match(/^#\s+(.*)$/))) { title = clean(m[1]); continue; }
    if ((m = line.match(/^##\s+(.*)$/))) { cur = { heading: clean(m[1]), lines: [] }; sections.push(cur); continue; }
    (cur ? cur.lines : intro).push(line);
  }
  const isIng = (x) => /zutat/i.test(x.heading);
  const isPrep = (x) => /zubereitung|anleitung/i.test(x.heading);
  const ingSecs = sections.filter(isIng);
  const prepSecs = sections.filter((x) => !isIng(x) && isPrep(x));
  const infoSecs = sections.filter((x) => !isIng(x) && !isPrep(x));

  const ingredients = []; // { label, items[] }
  for (const sec of ingSecs) {
    let group = { label: sec.heading, items: [] };
    ingredients.push(group);
    for (const l of sec.lines) {
      const h3 = l.match(/^###\s+(.*)$/);
      if (h3) { group = { label: clean(h3[1]), items: [] }; ingredients.push(group); continue; }
      const t = l.replace(/^\s*(?:[-*]|\d+[.)])\s+/, "").trim();
      if (t) group.items.push(t);
    }
  }

  const steps = []; // { group, text }
  for (const sec of prepSecs) {
    let group = prepSecs.length > 1 ? sec.heading : "";
    let last = null;
    for (const l of sec.lines) {
      const h3 = l.match(/^###\s+(.*)$/);
      if (h3) { group = clean(h3[1]); last = null; continue; }
      if (!l.trim()) { last = null; continue; }
      const item = l.match(/^\s*(?:[-*]|\d+[.)])\s+(.*)$/);
      if (item) { last = { group, text: item[1].trim() }; steps.push(last); }
      else if (last && /^\s+/.test(l)) last.text += " " + l.trim();
      else { last = { group, text: l.trim() }; steps.push(last); }
    }
  }
  const info = [...intro, ...infoSecs.flatMap((x) => ["", "## " + x.heading, ...x.lines])].join("\n").trim();
  return { title, ingredients: ingredients.filter((g) => g.items.length), steps, info };
}

function openCookMode(body) {
  const rec = parseRecipe(body);
  const pages = [];
  if (rec.ingredients.length || rec.info) pages.push({ kind: "ing" });
  rec.steps.forEach((st, i) => pages.push({ kind: "step", step: st, n: i + 1 }));
  if (!rec.steps.length) pages.splice(0, pages.length, { kind: "all" });
  else pages.push({ kind: "done" });
  let i = 0;

  const dlg = h("dialog", { class: "cook" });
  const bar = h("div", { class: "cook-progress" }, h("span", {}));
  const label = h("span", { class: "cook-label" });
  const body_ = h("div", { class: "cook-body" });
  const back = h("button", { type: "button", class: "btn cook-nav", onClick: () => go(-1) }, "← Zurück");
  const next = h("button", { type: "button", class: "btn primary cook-nav", onClick: () => go(1) }, "Weiter →");
  const close = h("button", { type: "button", class: "btn cook-close", "aria-label": "Kochmodus beenden", onClick: () => dlg.close() }, "✕");

  function go(d) { i = Math.max(0, Math.min(pages.length - 1, i + d)); paint(); }
  function paint() {
    const p = pages[i];
    const total = rec.steps.length;
    bar.firstChild.style.width = (pages.length > 1 ? (i / (pages.length - 1)) * 100 : 100) + "%";
    label.textContent = p.kind === "step" ? `Schritt ${p.n} von ${total}` : p.kind === "ing" ? "Zutaten" : p.kind === "done" ? "Fertig" : "Rezept";
    body_.replaceChildren();
    if (p.kind === "ing") {
      for (const g of rec.ingredients) {
        body_.append(h("h3", { class: "cook-group" }, g.label));
        body_.append(h("ul", { class: "cook-ing" }, ...g.items.map((t) => h("li", {},
          h("button", { type: "button", "aria-pressed": "false", onClick: (e) => {
            const b = e.currentTarget; b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
          } }, ...inlineNodes(t))))));
      }
      if (rec.info) body_.append(h("h3", { class: "cook-group" }, "Gut zu wissen"), h("div", { class: "cook-info" }, renderMarkdown(rec.info)));
      body_.append(h("p", { class: "cook-hint" }, "Tippe eine Zutat an, wenn sie bereitliegt."));
    } else if (p.kind === "step") {
      body_.append(p.step.group ? h("div", { class: "cook-group" }, p.step.group) : null,
        h("p", { class: "cook-step" }, ...inlineNodes(p.step.text)));
    } else if (p.kind === "done") {
      body_.append(h("p", { class: "cook-step cook-done" }, "Fertig! 🍽️"), h("p", { class: "cook-hint" }, "Guten Appetit."));
    } else {
      body_.append(h("div", { class: "cook-info" }, renderMarkdown(body)));
    }
    body_.scrollTop = 0;
    back.disabled = i === 0;
    next.hidden = i === pages.length - 1;
  }

  // Wischen und Tasten
  let sx = 0, sy = 0;
  body_.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  body_.addEventListener("touchend", (e) => {
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  }, { passive: true });
  dlg.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); go(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
  });

  // Bildschirm anlassen, solange gekocht wird (wenn das Gerät es kann)
  let lock = null;
  const keepAwake = async () => { try { lock = await navigator.wakeLock?.request("screen"); } catch { /* egal */ } };
  const onVisible = () => { if (document.visibilityState === "visible") keepAwake(); };
  keepAwake();
  document.addEventListener("visibilitychange", onVisible);
  dlg.addEventListener("close", () => { document.removeEventListener("visibilitychange", onVisible); lock?.release?.().catch(() => {}); });

  dlg.append(h("div", { class: "cook-wrap" },
    h("div", { class: "cook-top" }, h("div", { class: "cook-title" }, rec.title || "Rezept", label), close),
    bar, body_, h("div", { class: "cook-foot" }, back, next)));
  showDialog(dlg, { focusDialog: true });
  paint();
}

// Seite "Notizen": Formular, Filter nach Area, Liste
// Neue Notiz: ein Fenster mit allen Feldern; Dateien werden mit der Notiz gespeichert (sie braucht dafür eine Nummer).
// preset: {area_id, resource_id}; ohne Angabe gilt die Area, die im Reiter "Notizen" gerade gewählt ist.
function openNewNoteDialog(preset = { area_id: noteView.areaId, resource_id: null }) {
  if (needOnline()) return;
  if (!areas.length && !(FEATURES.resources && resources.length)) { openAreasDialog(); return; }
  const dlg = h("dialog");
  const saveBtn = h("button", { type: "submit", class: "btn primary" }, "Notiz speichern");
  const fields = noteFields(preset, { onChange: updateSave, onSubmit: save, rows: 6 });

  const pending = [];
  const pendingBox = h("div", { class: "attach" });
  const pickInput = h("input", {
    type: "file", multiple: true, accept: ATT_ACCEPT, hidden: true,
    onChange: (e) => { pending.push(...e.target.files); e.target.value = ""; paintPending(); },
  });
  function paintPending() {
    pendingBox.replaceChildren(...[
      h("span", { class: "label" }, "Anhänge"),
      ...pending.map((f, i) => h("div", { class: "file-row" },
        h("span", { class: "file-ico", "aria-hidden": "true" }, "📎"),
        h("span", { class: "file-name" }, f.name), h("span", { class: "hint" }, fmtSize(f.size)),
        h("button", { type: "button", class: "btn small", "aria-label": "Entfernen", onClick: () => { pending.splice(i, 1); paintPending(); } }, "×"))),
      h("div", { class: "attach-actions" },
        h("button", { type: "button", class: "btn small", onClick: () => pickInput.click() }, "+ Datei hinzufügen"),
        h("span", { class: "hint" }, "Wird mit der Notiz gespeichert")),
      pickInput,
    ]);
  }
  paintPending();

  function updateSave() { saveBtn.disabled = !fields.isValid(); }
  async function save() {
    if (!fields.isValid()) return;
    saveBtn.disabled = true;
    try {
      const note = await createNote(fields.values(), fields.tagSel());
      dlg.close();
      toast("Gespeichert");
      for (const f of pending.splice(0)) {
        try { await uploadAttachment(note.id, f); } catch (e) { toast("Notiz gespeichert, aber „" + f.name + "“ nicht: " + e.message, true); }
      }
    } catch (e) {
      toast("Nicht gespeichert: " + e.message, true);
      updateSave();
    }
  }

  dlg.append(h("form", { class: "sheet", onSubmit: (e) => { e.preventDefault(); save(); } },
    h("h2", {}, "Neue Notiz"),
    fields.el, pendingBox,
    h("div", { class: "row-actions" }, h("span", { class: "hint" }, "Strg/⌘ + Enter speichert"),
      h("div", { class: "right" },
        h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Abbrechen"), saveBtn))));
  showDialog(dlg);
  updateSave();
  fields.textarea.focus();
}

function buildNotesPage() {
  const newBtn = h("button", { type: "button", class: "btn primary big-new", onClick: () => openNewNoteDialog() }, "+ Neue Notiz");
  const filters = h("nav", { class: "filters", "aria-label": "Notizen nach Area" });
  const list = h("ul", { class: "list t-notes" });
  const kpis = h("div");
  return { el: h("section", { class: "page-stack" }, kpis, newBtn, h("section", { class: "card dash-card list-card" }, filters, list)), kpis, newBtn, filters, list };
}

function renderNotes() {
  const n = ui.notes;
  if (!n) return;
  const hasAreas = areas.length > 0;
  n.newBtn.hidden = !hasAreas || !!notesError;

  if (notesError) {
    n.filters.replaceChildren();
    n.list.replaceChildren(h("li", { class: "empty" }, "Notizen sind noch nicht eingerichtet: " + notesError));
    return;
  }
  if (!hasAreas) {
    n.filters.replaceChildren();
    n.list.replaceChildren(h("li", { class: "empty" },
      h("p", {}, "Lege zuerst deine erste Area an."),
      h("button", { type: "button", class: "btn primary", onClick: openAreasDialog }, "Areas verwalten")));
    return;
  }
  if (noteView.areaId && !areas.some((a) => a.id === noteView.areaId)) noteView.areaId = null;

  noteView.resourceId = null;
  const mine = areaNotes();
  const chips = [
    { area: null, label: "Alle", count: mine.length },
    ...areas.map((a) => ({ area: a.id, ac: areaColor(a.id), label: a.name, count: mine.filter((x) => x.area_id === a.id).length })),
  ];
  n.filters.replaceChildren(...chips.map((c) => h("button", {
    type: "button", class: "chip" + (c.ac ?? ""), "aria-pressed": String(noteView.areaId === c.area),
    onClick: () => { noteView.areaId = c.area; renderNotes(); },
  }, c.label, c.count ? h("span", { class: "count" }, String(c.count)) : null)));
  revealActiveChip(n.filters);

  const weekAgo = Date.now() - 7 * 86400000;
  n.kpis.replaceChildren(h("div", { class: "kpis" },
    kpiTile("Notizen", mine.length, `${new Set(mine.map((x) => x.area_id)).size} Areas`, "bk-all"),
    kpiTile("Angeheftet", mine.filter((x) => x.pinned_at).length, "oben in der Liste", "bk-today"),
    kpiTile("In 7 Tagen geändert", mine.filter((x) => new Date(x.updated_at).getTime() >= weekAgo).length, "", "bk-week"),
    kpiTile("Mit Anhang", mine.filter((x) => (x.files ?? []).length).length, "", "bk-later")));

  const shown = mine.filter((x) => !noteView.areaId || x.area_id === noteView.areaId);
  n.list.replaceChildren(...(shown.length
    ? [thead(["", "Name", "Zuordnung", COL_TAGS, "Geändert"]), ...shown.map(noteRow)]
    : [h("li", { class: "empty" }, "Noch keine Notizen.")]));
}

// ---------- Projekte ----------
async function createProject(values) {
  const { data, error } = await sb.from("projects").insert(values).select(PROJECT_COLS).single();
  if (error) throw error;
  projects.push(data);
  sortProjects();
  render();
  return data;
}

async function updateProject(id, patch) {
  const { data, error } = await sb.from("projects").update(patch).eq("id", id).select(PROJECT_COLS).single();
  if (error) throw error;
  projects = projects.map((p) => (p.id === id ? data : p));
  sortProjects();
  render();
}

// Aufgaben und Notizen bleiben erhalten, nur die Zuordnung entfällt (macht die Datenbank).
async function deleteProject(id) {
  const { error } = await sb.from("projects").delete().eq("id", id);
  if (error) throw error;
  projects = projects.filter((p) => p.id !== id);
  for (const x of [...openTasks, ...doneTasks, ...extraTasks.values(), ...notes]) if (x.project_id === id) x.project_id = null;
  render();
}

// Pfad-Feld mit "Pfad kopieren". Am Mac zusätzlich "Im Finder öffnen": Das ruft den Mac-Kurzbefehl "Ordner öffnen" auf
// (eine Webseite darf Ordner nicht selbst öffnen). Auf dem iPhone gibt es diesen Knopf nicht.
const IS_MAC = /Mac/.test(navigator.platform) && navigator.maxTouchPoints === 0;
function folderRow(folder) {
  const path = () => folder.value.trim();
  const needPath = () => { if (!path()) { toast("Noch kein Pfad eingetragen.", true); return false; } return true; };
  const copyBtn = h("button", {
    type: "button", class: "btn small",
    onClick: async () => {
      if (!needPath()) return;
      try { await navigator.clipboard.writeText(path()); toast("Pfad kopiert"); } catch { toast("Kopieren nicht möglich.", true); }
    },
  }, "Pfad kopieren");
  const openBtn = IS_MAC ? h("button", {
    type: "button", class: "btn small",
    onClick: () => {
      if (!needPath()) return;
      toast("Öffne im Finder …");
      location.href = "shortcuts://run-shortcut?name=" + encodeURIComponent("Ordner öffnen".normalize("NFD")) + "&input=text&text=" + encodeURIComponent(path());
    },
  }, "Im Finder öffnen") : null;
  return h("div", {},
    h("div", { class: "area-row" }, folder, h("div", { class: "tools" }, openBtn, copyBtn)),
    h("p", { class: "hint" }, IS_MAC
      ? "„Im Finder öffnen“ braucht den Kurzbefehl „Ordner öffnen“ auf diesem Mac. Es öffnet nur vorhandene Ordner im Benutzerordner."
      : "Der Pfad dient der Orientierung. Geöffnet werden kann der Ordner nur am Mac."));
}

// Eingabefelder für ein Projekt. Kurz (Formular): Name und Area. Voll (Dialog): zusätzlich Ziel, Enddatum, Finder-Ordner.
function projectFields(init, { onChange, onSubmit, full = false, lockArea = false }) {
  const s = { areaId: init.area_id ?? null };
  const name = h("input", {
    type: "text", class: "text-input", placeholder: "Neues Projekt …", value: init.name ?? "",
    maxlength: 120, enterkeyhint: "done", autocomplete: "off", "aria-label": "Projektname",
    onInput: () => onChange?.(),
    onKeydown: (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); onSubmit?.(); } },
  });
  const areaBox = h("div", { class: "chips", role: "group", "aria-label": "Area" });
  function paint() {
    if (s.areaId && !areas.some((a) => a.id === s.areaId)) s.areaId = null;
    areaBox.replaceChildren(...areas.map((a, i) => h("button", {
      type: "button", class: "chip" + areaColor(a.id), disabled: lockArea && s.areaId !== a.id, "aria-pressed": String(s.areaId === a.id),
      onClick: (e) => {
        s.areaId = a.id;
        paint();
        onChange?.();
        if (e.detail === 0) areaBox.children[i]?.focus();
        else if (window.matchMedia("(pointer: fine)").matches) name.focus();
      },
    }, a.name)));
  }
  paint();

  const goal = h("input", { type: "text", class: "field", value: init.goal ?? "", maxlength: 500, placeholder: "Was soll am Ende erreicht sein?", "aria-label": "Ziel" });
  const due = h("input", { type: "date", class: "field", value: init.due_date ?? "", "aria-label": "Enddatum" });
  const folder = h("input", {
    type: "text", class: "field", value: init.folder ?? "", maxlength: 500, placeholder: "~/01 Projekte/Umzug", "aria-label": "Finder-Ordner",
    autocapitalize: "off", autocorrect: "off", spellcheck: "false",
  });

  const groups = [fgroup(lockArea ? "Area (gilt für das ganze Projekt)" : "Area (Pflicht)", areaBox)];
  if (full) groups.push(fgroup("Ziel", goal), fgroup("Enddatum (optional)", due), fgroup("Finder-Ordner (optional)", folderRow(folder)));
  return {
    el: h("div", { class: "fields" }, name, h("div", { class: "fgrid" }, ...groups)),
    input: name, repaint: paint,
    isValid: () => name.value.trim() !== "" && !!s.areaId,
    values: () => (full
      ? { name: name.value.trim(), area_id: s.areaId, goal: goal.value.trim() || null, due_date: due.value || null, folder: folder.value.trim() || null }
      : { name: name.value.trim(), area_id: s.areaId }),
  };
}

function openProjectDialog(start) {
  const project = () => projectOf(start.id) ?? start;
  const used = [...openTasks, ...doneTasks, ...notes].some((x) => x.project_id === start.id);
  const dlg = h("dialog");
  const fields = projectFields(start, { full: true, lockArea: used, onChange: updateSave, onSubmit: save });
  const saveBtn = h("button", { type: "submit", class: "btn primary" }, "Speichern");
  function updateSave() { saveBtn.disabled = !fields.isValid(); }

  async function save() {
    if (!fields.isValid()) return;
    saveBtn.disabled = true;
    try {
      await updateProject(start.id, fields.values());
      dlg.close();
    } catch (e) {
      toast("Nicht gespeichert: " + e.message, true);
      updateSave();
    }
  }

  const archived = !!project().archived_at;
  const archiveBtn = h("button", {
    type: "button", class: "btn",
    onClick: async () => {
      try {
        await updateProject(start.id, { archived_at: archived ? null : new Date().toISOString() });
        toast(archived ? "Wiederhergestellt" : "Archiviert");
        dlg.close();
      } catch (e) { toast("Nicht geändert: " + e.message, true); }
    },
  }, archived ? "Wiederherstellen" : "Archivieren");
  const del = confirmButton("Löschen", "Wirklich löschen?", async () => {
    try { await deleteProject(start.id); dlg.close(); } catch (e) { toast("Nicht gelöscht: " + e.message, true); }
  });

  // Was zum Projekt gehört (aktualisiert sich, wenn man darin etwas ändert).
  const items = h("div", { class: "links" });
  function paintItems() {
    const ts = openTasks.filter((t) => t.project_id === start.id).sort(compareOpen);
    const ns = notes.filter((n) => n.project_id === start.id);
    const doneN = doneTasks.filter((t) => t.project_id === start.id).length;
    const rowBtn = (title, sub, onClick) => h("div", { class: "link-row" },
      h("button", { type: "button", class: "link-open", onClick },
        h("span", { class: "title" }, title), sub ? h("span", { class: "hint" }, sub) : null));
    items.replaceChildren(
      h("span", { class: "label" }, "Offene Aufgaben"),
      ...(ts.length ? ts.map((t) => rowBtn(t.title, t.due_date ? dueLabel(t.due_date) : "", () => openEditDialog(t)))
        : [h("p", { class: "hint" }, doneN ? `Keine offenen Aufgaben (${doneN} erledigt).` : "Noch keine Aufgaben. Wähle beim Anlegen einer Aufgabe dieses Projekt aus.")]),
      h("span", { class: "label" }, "Notizen"),
      ...(ns.length ? ns.map((n) => rowBtn(noteTexts(n.body).title || "(leer)", shortWhen(n.updated_at), () => openNoteDialog(n)))
        : [h("p", { class: "hint" }, "Noch keine Notizen.")]));
  }
  linkPainters.add(paintItems);
  dlg.addEventListener("close", () => linkPainters.delete(paintItems));
  paintItems();

  dlg.append(h("form", { class: "sheet", onSubmit: (e) => { e.preventDefault(); save(); } },
    h("h2", {}, archived ? "Projekt (archiviert)" : "Projekt"),
    fields.el, items,
    h("div", { class: "row-actions" }, del,
      h("div", { class: "right" }, archiveBtn,
        h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Abbrechen"), saveBtn))));
  showDialog(dlg, { focusDialog: true });
  updateSave();
}

// Seite "Projekte": Formular, Reiter Aktiv/Archiv, Liste
function buildProjectsPage() {
  const form = h("form", { class: "card add", onSubmit: (e) => { e.preventDefault(); saveNew(); } });
  const saveBtn = h("button", { type: "submit", class: "btn primary" }, "Projekt anlegen");
  let fields = projectFields({}, { onChange: updateSave, onSubmit: saveNew });

  function updateSave() { saveBtn.disabled = !fields.isValid(); }
  async function saveNew() {
    if (!fields.isValid()) return;
    saveBtn.disabled = true;
    try {
      await createProject(fields.values());
      fields = projectFields({}, { onChange: updateSave, onSubmit: saveNew });
      form.replaceChildren(fields.el, h("div", { class: "actions" }, h("span", { class: "hint" }, "Ziel, Enddatum und Ordner trägst du danach ein."), saveBtn));
      fields.input.focus();
      toast("Gespeichert");
    } catch (e) {
      toast("Nicht gespeichert: " + e.message, true);
    }
    updateSave();
  }
  form.append(fields.el, h("div", { class: "actions" }, h("span", { class: "hint" }, "Ziel, Enddatum und Ordner trägst du danach ein."), saveBtn));

  const filters = h("nav", { class: "filters", "aria-label": "Projekte" });
  const list = h("ul", { class: "list t-projects" });
  updateSave();
  return { el: h("section", {}, form, filters, list), form, filters, list, repaint: () => fields.repaint(), updateSave };
}

function projectRow(p) {
  const nTasks = openCount((t) => t.project_id === p.id);
  const nNotes = notes.filter((n) => n.project_id === p.id).length;
  const overdue = !p.archived_at && p.due_date && p.due_date < iso(startOfToday());
  const counts = [nTasks ? `${nTasks} offen` : null, nNotes ? `${nNotes} ${nNotes === 1 ? "Notiz" : "Notizen"}` : null].filter(Boolean).join(" · ");
  return h("li", { class: "row project-row" },
    h("span", { class: "proj-ico", "aria-hidden": "true" }, "▸"),
    h("button", { type: "button", class: "name", onClick: () => openProjectDialog(p) },
      h("span", { class: "title" }, p.name),
      p.goal ? h("span", { class: "excerpt" }, p.goal) : null),
    h("div", { class: "cells" },
      h("span", { class: "cell area" }, areaBadge(p.area_id)),
      h("span", { class: "cell due" }, p.due_date
        ? h("span", { class: "badge" + (overdue ? " overdue" : "") }, (overdue ? "Überfällig · " : "") + dueLabel(p.due_date)) : null),
      h("span", { class: "cell when" }, counts)));
}

function renderProjects() {
  const n = ui.projects;
  if (!n) return;
  n.form.hidden = !areas.length || !!projectsError;
  n.repaint();
  n.updateSave();

  if (projectsError) {
    n.filters.replaceChildren();
    n.list.replaceChildren(h("li", { class: "empty" }, "Projekte sind noch nicht eingerichtet: " + projectsError));
    return;
  }
  if (!areas.length) {
    n.filters.replaceChildren();
    n.list.replaceChildren(h("li", { class: "empty" },
      h("p", {}, "Lege zuerst deine erste Area an."),
      h("button", { type: "button", class: "btn primary", onClick: openAreasDialog }, "Areas verwalten")));
    return;
  }
  const active = projects.filter((p) => !p.archived_at);
  const archived = projects.filter((p) => p.archived_at);
  n.filters.replaceChildren(...[[false, "Aktiv", active.length], [true, "Archiv", archived.length]].map(([isArchive, label, count]) => h("button", {
    type: "button", class: "chip", "aria-pressed": String(projectView.archived === isArchive),
    onClick: () => { projectView.archived = isArchive; renderProjects(); },
  }, label, count ? h("span", { class: "count" }, String(count)) : null)));

  const shown = projectView.archived ? archived : active;
  n.list.replaceChildren(...(shown.length
    ? [thead(["", "Name", "Area", "Enddatum", "Inhalt"]), ...shown.map(projectRow)]
    : [h("li", { class: "empty" }, projectView.archived ? "Noch nichts archiviert." : "Noch keine Projekte.")]));
}

// ---------- Ressourcen ----------
async function createResource(values) {
  const { data, error } = await sb.from("resources").insert(values).select(RESOURCE_COLS).single();
  if (error) throw error;
  resources.push(data);
  sortResources();
  render();
  return data;
}

async function updateResource(id, patch) {
  const { data, error } = await sb.from("resources").update(patch).eq("id", id).select(RESOURCE_COLS).single();
  if (error) throw error;
  resources = resources.map((r) => (r.id === id ? data : r));
  sortResources();
  render();
}

// Nur möglich, wenn nichts mehr in der Ressource liegt (die Datenbank verbietet es sonst).
async function deleteResource(id) {
  const { error } = await sb.from("resources").delete().eq("id", id);
  if (error) throw error.code === "23503" ? new Error("Es liegen noch Aufgaben oder Notizen darin. Verschiebe sie zuerst in eine andere Area oder Ressource.") : error;
  resources = resources.filter((r) => r.id !== id);
  if (resourcePageId === id) resourcePageId = null;
  render();
}

// Eingabefelder für eine Ressource. Kurz (Formular): nur der Name. Voll (Dialog): zusätzlich Beschreibung und Finder-Ordner.
function resourceFields(init, { onChange, onSubmit, full = false }) {
  const name = h("input", {
    type: "text", class: "text-input", placeholder: "Neue Ressource, z. B. Design-Trends …", value: init.name ?? "",
    maxlength: 120, enterkeyhint: "done", autocomplete: "off", "aria-label": "Name der Ressource",
    onInput: () => onChange?.(),
    onKeydown: (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); onSubmit?.(); } },
  });
  const desc = h("input", { type: "text", class: "field", value: init.description ?? "", maxlength: 500, placeholder: "Worum geht es?", "aria-label": "Beschreibung" });
  const folder = h("input", {
    type: "text", class: "field", value: init.folder ?? "", maxlength: 500, placeholder: "~/03 Ressourcen/Design-Trends", "aria-label": "Finder-Ordner",
    autocapitalize: "off", autocorrect: "off", spellcheck: "false",
  });
  const groups = full ? [fgroup("Beschreibung", desc), fgroup("Finder-Ordner (optional)", folderRow(folder))] : [];
  return {
    el: h("div", { class: "fields" }, name, groups.length ? h("div", { class: "fgrid" }, ...groups) : null),
    input: name,
    isValid: () => name.value.trim() !== "",
    values: () => (full
      ? { name: name.value.trim(), description: desc.value.trim() || null, folder: folder.value.trim() || null }
      : { name: name.value.trim() }),
  };
}

function openResourceDialog(start) {
  const resource = () => resourceOf(start.id) ?? start;
  const dlg = h("dialog");
  const fields = resourceFields(start, { full: true, onChange: updateSave, onSubmit: save });
  const saveBtn = h("button", { type: "submit", class: "btn primary" }, "Speichern");
  function updateSave() { saveBtn.disabled = !fields.isValid(); }

  async function save() {
    if (!fields.isValid()) return;
    saveBtn.disabled = true;
    try {
      await updateResource(start.id, fields.values());
      dlg.close();
    } catch (e) {
      toast("Nicht gespeichert: " + e.message, true);
      updateSave();
    }
  }

  const archived = !!resource().archived_at;
  const archiveBtn = h("button", {
    type: "button", class: "btn",
    onClick: async () => {
      try {
        await updateResource(start.id, { archived_at: archived ? null : new Date().toISOString() });
        toast(archived ? "Wiederhergestellt" : "Archiviert");
        dlg.close();
      } catch (e) { toast("Nicht geändert: " + e.message, true); }
    },
  }, archived ? "Wiederherstellen" : "Archivieren");
  const del = confirmButton("Löschen", "Wirklich löschen?", async () => {
    try { await deleteResource(start.id); dlg.close(); } catch (e) { toast("Nicht gelöscht: " + e.message, true); }
  });

  dlg.append(h("form", { class: "sheet", onSubmit: (e) => { e.preventDefault(); save(); } },
    h("h2", {}, archived ? "Ressource (archiviert)" : "Ressource"),
    fields.el,
    h("div", { class: "row-actions" }, del,
      h("div", { class: "right" }, archiveBtn,
        h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Abbrechen"), saveBtn))));
  showDialog(dlg, { focusDialog: true });
  updateSave();
}

// Neue Ressource: kleines Fenster mit Name, Beschreibung und Finder-Ordner
function openNewResourceDialog() {
  const dlg = h("dialog");
  const fields = resourceFields({}, { full: true, onChange: updateSave, onSubmit: save });
  const saveBtn = h("button", { type: "submit", class: "btn primary" }, "Ressource anlegen");
  function updateSave() { saveBtn.disabled = !fields.isValid(); }
  async function save() {
    if (!fields.isValid()) return;
    saveBtn.disabled = true;
    try {
      const r = await createResource(fields.values());
      dlg.close();
      toast("Gespeichert");
      goResource(r.id);
    } catch (e) {
      toast("Nicht gespeichert: " + e.message, true);
      updateSave();
    }
  }
  dlg.append(h("form", { class: "sheet", onSubmit: (e) => { e.preventDefault(); save(); } },
    h("h2", {}, "Neue Ressource"),
    fields.el,
    h("div", { class: "row-actions" }, h("span"),
      h("div", { class: "right" }, h("button", { type: "button", class: "btn", onClick: () => dlg.close() }, "Abbrechen"), saveBtn))));
  showDialog(dlg);
  updateSave();
}

// Seite "Ressourcen": Übersicht als Karten, Ansicht einer Ressource mit Aufgaben und Notizen
function buildResourcesPage() {
  const tools = h("div", { class: "page-tools" });
  const body = h("div");
  return { el: h("section", {}, tools, body), tools, body };
}

// Ressourcen-Karte (Ressourcen-Seite und Übersicht)
function resourceCardNode(r, today = iso(startOfToday())) {
  const mine = openTasks.filter((t) => t.resource_id === r.id);
  const late = mine.filter((t) => dueBucket(t, today) === "overdue").length;
  const nn = notes.filter((x) => x.resource_id === r.id).length;
  return h("button", { type: "button", class: "area-card ac ac-r", onClick: () => goResource(r.id) },
    h("span", { class: "ac-name" }, h("span", { class: "dot" }), "◆ " + r.name),
    h("span", { class: "ac-num" }, String(nn), h("small", {}, nn === 1 ? " Notiz" : " Notizen")),
    h("span", { class: "ac-sub" }, mine.length === 0 ? "Keine offenen Aufgaben" : `${mine.length} ${mine.length === 1 ? "offene Aufgabe" : "offene Aufgaben"}`, late ? h("span", { class: "badge overdue" }, `${late} überfällig`) : null));
}

function renderResources() {
  const n = ui.resources;
  if (!n) return;
  if (resourcePageId && !resourceOf(resourcePageId)) resourcePageId = null;
  const addBtn = h("button", { type: "button", class: "btn primary", onClick: openNewResourceDialog }, "+ Neue Ressource");

  if (resourcesError) {
    n.tools.replaceChildren();
    n.body.replaceChildren(h("div", { class: "empty" }, "Ressourcen sind noch nicht eingerichtet: " + resourcesError));
    return;
  }

  // Übersicht: jede Ressource als Karte, dazu Reiter Aktiv/Archiv
  if (!resourcePageId) {
    const active = resources.filter((r) => !r.archived_at);
    const archived = resources.filter((r) => r.archived_at);
    n.tools.replaceChildren(h("nav", { class: "filters", "aria-label": "Ressourcen" },
      ...[[false, "Aktiv", active.length], [true, "Archiv", archived.length]].map(([isArchive, label, count]) => h("button", {
        type: "button", class: "chip", "aria-pressed": String(resourceView.archived === isArchive),
        onClick: () => { resourceView.archived = isArchive; renderResources(); },
      }, label, count ? h("span", { class: "count" }, String(count)) : null))), addBtn);
    const shown = resourceView.archived ? archived : active;
    const today = iso(startOfToday());
    n.body.replaceChildren(shown.length
      ? h("div", { class: "dash-areas big" }, ...shown.map((r) => resourceCardNode(r, today)))
      : h("div", { class: "empty" }, h("p", {}, resourceView.archived ? "Noch nichts archiviert."
        : "Noch keine Ressourcen. Eine Ressource ist eine Sammlung, zum Beispiel „Rezeptbuch“ oder „Design-Trends“.")));
    return;
  }

  // Ansicht einer Ressource
  const res = resourceOf(resourcePageId);
  n.tools.replaceChildren();
  const ts = openTasks.filter((t) => t.resource_id === res.id).sort(compareOpen);
  const ns = notes.filter((x) => x.resource_id === res.id);
  const today = iso(startOfToday());
  const late = ts.filter((t) => dueBucket(t, today) === "overdue").length;
  const hero = h("div", { class: "area-hero ac ac-r" },
    h("div", { class: "hero-top" },
      h("button", { type: "button", class: "btn small", onClick: () => { resourcePageId = null; renderResources(); } }, "← Alle Ressourcen"),
      h("div", { class: "right" },
        res.archived_at ? null : h("button", { type: "button", class: "btn small", onClick: () => openNewNoteDialog({ area_id: null, resource_id: res.id }) }, "+ Neue Notiz"),
        h("button", { type: "button", class: "btn small", onClick: () => openResourceDialog(res) }, "Bearbeiten"))),
    h("h2", { class: "hero-name" }, h("span", { class: "dot" }), "◆ " + res.name + (res.archived_at ? " (archiviert)" : "")),
    res.description ? h("p", { class: "hero-desc" }, res.description) : null,
    h("div", { class: "hero-stats" },
      h("span", {}, h("strong", {}, String(ns.length)), ns.length === 1 ? " Notiz" : " Notizen"),
      h("span", {}, h("strong", {}, String(ts.length)), ts.length === 1 ? " offene Aufgabe" : " offene Aufgaben"),
      late ? h("span", { class: "badge overdue" }, `${late} überfällig`) : null));
  const section = (label, count, listClass, cols, rows, emptyText) => h("section", { class: "card dash-card" },
    h("h2", {}, `${label} (${count})`),
    count ? h("ul", { class: "list " + listClass }, thead(cols), ...rows) : h("p", { class: "hint dash-empty" }, emptyText));
  n.body.replaceChildren(hero, h("div", { class: "page-stack" },
    section("Notizen", ns.length, "t-notes", ["", "Name", "Zuordnung", COL_TAGS, "Geändert"], ns.map(noteRow), "Noch keine Notizen in dieser Ressource."),
    section("Offene Aufgaben", ts.length, "t-tasks", ["", "Name", "Zuordnung", "Fällig", "Dringlichkeit", COL_TAGS], ts.map(taskRow), "Keine offenen Aufgaben.")));
}

// ---------- Areas (eigene Seite: Übersicht und Ansicht je Area) ----------
function buildAreasPage() {
  const tools = h("div", { class: "page-tools" });
  const body = h("div");
  return { el: h("section", {}, tools, body), tools, body };
}

function renderAreas() {
  const n = ui.areas;
  if (!n) return;
  if (areaPageId && !areas.some((a) => a.id === areaPageId)) areaPageId = null;
  const manage = h("button", { type: "button", class: "btn small", onClick: openAreasDialog }, "Areas verwalten");

  if (!areas.length) {
    n.tools.replaceChildren();
    n.body.replaceChildren(h("div", { class: "empty" },
      h("p", {}, "Lege zuerst deine erste Area an, zum Beispiel „Beruf“, „Gesundheit“ oder „Haushalt“."),
      h("button", { type: "button", class: "btn primary", onClick: openAreasDialog }, "Areas verwalten")));
    return;
  }

  // Übersicht: jede Area als Karte
  if (!areaPageId) {
    n.tools.replaceChildren(manage);
    const today = iso(startOfToday());
    n.body.replaceChildren(h("div", { class: "dash-areas big" }, ...areas.map((a) => areaCardNode(a, today))));
    return;
  }

  // Ansicht einer Area: Kopf mit Zahlen, dann Projekte, offene Aufgaben, Notizen als Karten
  const area = areas.find((a) => a.id === areaPageId);
  n.tools.replaceChildren();
  const ps = projects.filter((p) => p.area_id === area.id && !p.archived_at);
  const ts = openTasks.filter((t) => t.area_id === area.id).sort(compareOpen);
  const ns = notes.filter((x) => x.area_id === area.id);
  const today = iso(startOfToday());
  const late = ts.filter((t) => dueBucket(t, today) === "overdue").length;
  const hero = h("div", { class: "area-hero" + areaColor(area.id) },
    h("div", { class: "hero-top" },
      h("button", { type: "button", class: "btn small", onClick: () => { areaPageId = null; renderAreas(); } }, "← Alle Areas"),
      manage),
    h("h2", { class: "hero-name" }, h("span", { class: "dot" }), area.name),
    h("div", { class: "hero-stats" },
      h("span", {}, h("strong", {}, String(ts.length)), ts.length === 1 ? " offene Aufgabe" : " offene Aufgaben"),
      h("span", {}, h("strong", {}, String(ns.length)), ns.length === 1 ? " Notiz" : " Notizen"),
      late ? h("span", { class: "badge overdue" }, `${late} überfällig`) : null));
  const section = (label, count, listClass, cols, rows, emptyText) => h("section", { class: "card dash-card" },
    h("h2", {}, `${label} (${count})`),
    count ? h("ul", { class: "list " + listClass }, thead(cols), ...rows) : h("p", { class: "hint dash-empty" }, emptyText));
  n.body.replaceChildren(hero, h("div", { class: "page-stack" },
    ...(FEATURES.projects ? [section("Projekte", ps.length, "t-projects", ["", "Name", "Area", "Enddatum", "Inhalt"], ps.map(projectRow), "Noch keine Projekte in dieser Area.")] : []),
    section("Offene Aufgaben", ts.length, "t-tasks", ["", "Name", "Area", "Fällig", "Dringlichkeit", COL_TAGS], ts.map(taskRow), "Keine offenen Aufgaben. 🎉"),
    section("Notizen", ns.length, "t-notes", ["", "Name", "Area", COL_TAGS, "Geändert"], ns.map(noteRow), "Noch keine Notizen in dieser Area.")));
}

// ---------- Suche (Aufgaben und Notizen, Wortstamm plus Wortteil) ----------
// Die Datenbank-Funktion search_all liefert Treffer; Fundstellen sind mit «…» markiert.
function buildSearch() {
  const input = h("input", {
    type: "search", class: "text-input", placeholder: "Suchen in Aufgaben und Notizen …",
    "aria-label": "Suchen", autocomplete: "off", enterkeyhint: "search",
    onInput: () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 250); },
    onKeydown: (e) => { if (e.key === "Escape") { input.value = ""; runSearch(); } },
  });
  const info = h("p", { class: "hint search-info" });
  const list = h("ul", { class: "list" });
  return { input, info, list, page: h("section", { hidden: true }, info, list), bar: h("div", { class: "searchbar" }, input) };
}

async function runSearch() {
  const q = ui.search.input.value.trim();
  searchQuery = q;
  if (q.length < 2) {
    searchSeq++;
    searchResults = [];
    searchPending = false;
    renderTabs();
    return;
  }
  const seq = ++searchSeq;
  searchPending = true;
  renderTabs();
  const { data, error } = await sb.rpc("search_all", { q });
  if (seq !== searchSeq) return; // inzwischen wurde etwas Neues gesucht
  searchPending = false;
  if (error) {
    toast(isNetworkError(error) ? "Die Suche braucht Internet." : "Suche fehlgeschlagen: " + error.message, true);
    searchResults = [];
  } else {
    searchResults = data;
  }
  renderTabs();
}

function clearSearch() {
  searchSeq++;
  searchQuery = "";
  searchResults = [];
  searchPending = false;
  if (ui.search) ui.search.input.value = "";
}

// Text mit «Markierung» in Elemente umwandeln; ohne Markierung (reine Wortteil-Treffer) wird der Suchbegriff selbst markiert.
function snippetNodes(raw, q) {
  const text = raw.replace(/^\s*(#{1,3}|[-*]|\d+\.)\s+/gm, "").replace(/\*\*|\*/g, "").replace(/\s+/g, " ").trim();
  if (text.includes("«")) {
    const parts = text.split("«");
    const out = [parts[0]];
    for (const p of parts.slice(1)) {
      const i = p.indexOf("»");
      if (i < 0) out.push(p);
      else out.push(h("mark", {}, p.slice(0, i)), p.slice(i + 1));
    }
    return out;
  }
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  return i < 0 ? [text] : [text.slice(0, i), h("mark", {}, text.slice(i, i + q.length)), text.slice(i + q.length)];
}

function resultRow(r) {
  const isTask = r.kind === "task";
  const meta = [
    h("span", { class: "badge kind" }, isTask ? "Aufgabe" : "Notiz"),
    placeBadge(r),
  ];
  if (isTask && r.status === "done") meta.push(h("span", { class: "badge" }, "Erledigt"));
  if (isTask && r.status === "open" && r.due_date) meta.push(h("span", { class: "badge" }, dueLabel(r.due_date)));
  for (const name of FEATURES.tags ? (r.tags ?? []) : []) meta.push(tagBadge("#" + name));
  const snippet = snippetNodes(r.snippet, searchQuery);
  return h("li", { class: "note" },
    h("button", { type: "button", class: "body", onClick: () => openResult(r) },
      isTask && !r.in_details ? h("span", { class: "title" }, ...snippet) : h("span", { class: "title" }, isTask ? r.head : (noteTexts(r.head).title || "(leer)")),
      isTask && !r.in_details ? null : h("span", { class: "excerpt" }, ...snippet),
      h("span", { class: "meta" }, meta)));
}

async function openResult(r) {
  if (r.kind === "task") {
    let t = [...openTasks, ...doneTasks].find((x) => x.id === r.id);
    if (!t) {
      const { data } = await sb.from("tasks").select(TASK_SEL).eq("id", r.id).single();
      if (data) { t = normTask(data); extraTasks.set(t.id, t); }
    }
    if (t) openEditDialog(t);
  } else {
    let n = notes.find((x) => x.id === r.id);
    if (!n) {
      const { data } = await sb.from("notes").select(NOTE_SEL).eq("id", r.id).single();
      if (data) n = normNote(data);
    }
    if (n) openNoteDialog(n);
  }
}

function renderSearch() {
  const s = ui.search;
  if (!s) return;
  s.page.hidden = !isSearching();
  if (!isSearching()) return;
  s.info.textContent = searchPending && !searchResults.length ? "Suche …"
    : searchResults.length ? `${searchResults.length} Treffer` : "Keine Treffer.";
  s.list.replaceChildren(...searchResults.map(resultRow));
}

// ---------- Übersicht (Dashboard) ----------
const SVGNS = "http://www.w3.org/2000/svg";
function svgEl(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const kid of kids) if (kid) el.append(kid);
  return el;
}

function goTasks(v) {
  view = v;
  setPage("tasks");
  render();
  window.scrollTo({ top: 0 });
}
function goResource(id) {
  resourcePageId = id;
  setPage("resources");
  renderResources();
  window.scrollTo({ top: 0 });
}
function goArea(id) {
  areaPageId = id;
  setPage("areas");
  renderAreas();
  window.scrollTo({ top: 0 });
}

function dashCard(title, ...kids) {
  return h("section", { class: "card dash-card" }, h("h2", {}, title), ...kids);
}

// Zeitleiste: waagrechte Linie von heute nach rechts, Überfälliges links davon. Aufgaben mit festem Datum hängen als Karten an der Linie.
// Zoom (2 Wochen / Monat / 3 Monate / Jahr), Ziehen oder Wischen zum Blättern, Punkt oder Karte antippen öffnet die Aufgabe bzw. alle des Tages.
const TL_ZOOMS = [
  { key: "w2", label: "2 Wochen", days: 14, px: 110 },
  { key: "m1", label: "Monat", days: 31, px: 48 },
  { key: "m3", label: "3 Monate", days: 92, px: 22 },
  { key: "y1", label: "Jahr", days: 365, px: 6 },
];
const tlState = { zoom: "m1", sel: null, scroll: null };
const TL_X0 = 200, TL_CARD_W = 156, TL_CARD_H = 64, TL_GAP = 8;

function timelineCard(today) {
  const dated = openTasks.filter((t) => t.due_date).sort((a, b) => a.due_date.localeCompare(b.due_date) || compareOpen(a, b));
  if (!dated.length) return dashCard("Zeitleiste", h("p", { class: "hint dash-empty" }, "Keine Aufgaben mit Datum."));
  const old = document.querySelector(".tl-scroll"); // beim Neuzeichnen die Stelle behalten
  if (old && tlState.scroll !== null) tlState.scroll = old.scrollLeft;
  const zoom = TL_ZOOMS.find((z) => z.key === tlState.zoom) ?? TL_ZOOMS[1];
  const t0 = startOfToday();
  const xOf = (dateStr) => TL_X0 + Math.round((parseISO(dateStr) - t0) / 86400000) * zoom.px;
  const fmt = (d, o) => new Intl.DateTimeFormat("de-DE", o).format(d);
  const dayName = (d) => fmt(d, { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === t0.getFullYear() ? undefined : "numeric" });

  // Gruppen: Überfälliges als ein Punkt links, danach je Tag ein Punkt
  const late = dated.filter((t) => t.due_date < today);
  const groups = [];
  if (late.length) groups.push({ key: "late", cls: "late", x: 24, label: "Überfällig", rel: late.length === 1 ? "1 Aufgabe" : `${late.length} Aufgaben`, tasks: late });
  let beyond = 0;
  for (const t of dated.filter((x) => x.due_date >= today)) {
    const diff = Math.round((parseISO(t.due_date) - t0) / 86400000);
    if (diff > zoom.days) { beyond++; continue; }
    const g = groups[groups.length - 1];
    if (g && g.key === t.due_date) { g.tasks.push(t); continue; }
    const d = parseISO(t.due_date);
    groups.push({ key: t.due_date, cls: diff === 0 ? "today" : "", x: xOf(t.due_date), label: diff === 0 ? "Heute" : dayName(d),
      rel: diff === 0 ? "" : diff === 1 ? "Morgen" : `in ${diff} Tagen`, tasks: [t] });
  }

  // Karten auf Bahnen verteilen (abwechselnd oberhalb/unterhalb), damit sie sich nicht überdecken
  const lanes = { up: [], down: [] };
  for (const g of groups) {
    const left = g.x - 8;
    let placed = false;
    for (let k = 0; !placed; k++) {
      for (const side of ["up", "down"]) {
        if ((lanes[side][k] ?? -Infinity) + TL_GAP <= left) { g.side = side; g.lane = k; lanes[side][k] = left + TL_CARD_W; placed = true; break; }
      }
    }
  }
  const up = lanes.up.length, down = lanes.down.length;
  const lineY = Math.max(1, up) * (TL_CARD_H + TL_GAP) + 22;
  const stageH = lineY + 36 + (down ? 4 + down * (TL_CARD_H + TL_GAP) : 0);
  const stageW = TL_X0 + zoom.days * zoom.px + TL_CARD_W + 40;

  const stage = h("div", { class: "tl-stage", style: `width:${stageW}px;height:${stageH}px` });
  stage.append(h("div", { class: "tl-line", style: `top:${lineY}px;left:12px;width:${stageW - 24}px` }));
  // Heute-Linie
  stage.append(h("div", { class: "tl-todayline", style: `left:${TL_X0}px;top:6px;height:${stageH - 12}px` }));

  // Teilstriche und Beschriftung der Achse
  const tick = (x, label, major, cls = "") => {
    stage.append(h("div", { class: "tl-tick" + (major ? " major" : "") + cls, style: `left:${x}px;top:${lineY}px` }));
    if (label) stage.append(h("div", { class: "tl-tlabel" + cls, style: `left:${x}px;top:${lineY + 8}px` }, label));
  };
  for (let i = 0; i <= zoom.days; i++) {
    const d = addDays(t0, i), x = TL_X0 + i * zoom.px;
    const monday = d.getDay() === 1, first = d.getDate() === 1;
    if (i === 0) { tick(x, "Heute", true, " today"); continue; }
    if (zoom.key === "w2") tick(x, fmt(d, { weekday: "short", day: "numeric" }) + (first ? " " + fmt(d, { month: "short" }) : ""), monday || first);
    else if (zoom.key === "m1") tick(x, monday || first ? fmt(d, { day: "numeric", month: "short" }) : "", monday || first);
    else if (zoom.key === "m3") { if (monday || first) tick(x, fmt(d, { day: "numeric", month: "short" }), first); }
    else if (first) tick(x, fmt(d, { month: "short" }) + (d.getMonth() === 0 ? " " + d.getFullYear() : ""), true);
  }

  const selected = () => groups.find((g) => g.key === tlState.sel);
  const panel = h("div", { class: "tl-panel" });
  function paintPanel() {
    const g = selected();
    stage.querySelectorAll(".tl-dot").forEach((n) => n.setAttribute("aria-pressed", String(n.dataset.key === tlState.sel)));
    if (!g) { panel.replaceChildren(h("p", { class: "hint" }, "Wische nach links und rechts, um die Zeit zu verschieben. Tippe einen Punkt oder eine Karte an; bei einem Tag mit mehreren Aufgaben erscheint hier die ganze Liste.")); return; }
    panel.replaceChildren(
      h("div", { class: "tl-panel-head" }, h("strong", {}, g.label), g.rel ? h("span", { class: "tl-rel" }, g.rel) : null,
        h("button", { type: "button", class: "btn small ghost", onClick: () => { tlState.sel = null; paintPanel(); } }, "Schließen")),
      ...g.tasks.map((t) => h("button", { type: "button", class: "tl-item" + placeColor(t), onClick: () => openEditDialog(t) },
        h("span", { class: "tl-title" }, t.title),
        g.cls === "late" ? h("span", { class: "tl-when" }, dueLabel(t.due_date)) : null,
        t.priority > 0 ? h("span", { class: "badge prio-" + t.priority }, PRIORITIES[t.priority].label) : null,
        h("span", { class: "tl-place" }, placeBadge(t)))));
  }
  const pick = (g) => { if (g.tasks.length === 1) openEditDialog(g.tasks[0]); else { tlState.sel = g.key; paintPanel(); } };

  for (const g of groups) {
    const n = g.tasks.length;
    const top = g.side === "up" ? lineY - 18 - (g.lane + 1) * (TL_CARD_H + TL_GAP) + TL_GAP : lineY + 40 + g.lane * (TL_CARD_H + TL_GAP);
    const conTop = g.side === "up" ? top + TL_CARD_H : lineY;
    const conH = g.side === "up" ? lineY - (top + TL_CARD_H) : top - lineY;
    stage.append(h("div", { class: "tl-con " + g.cls, style: `left:${g.x - 1}px;top:${conTop}px;height:${conH}px` }));
    stage.append(h("button", { type: "button", class: "tl-dot " + g.cls, "data-key": g.key, "aria-pressed": "false",
      style: `left:${g.x}px;top:${lineY}px`, "aria-label": `${g.label}: ${n} ${n === 1 ? "Aufgabe" : "Aufgaben"}`, onClick: () => pick(g) }, n > 1 ? String(n) : ""));
    const first = g.tasks[0];
    stage.append(h("button", { type: "button", class: "tl-card " + g.cls + placeColor(first) + (first.priority === 2 ? " urgent" : ""),
      style: `left:${g.x - 8}px;top:${top}px;width:${TL_CARD_W}px;height:${TL_CARD_H}px`, onClick: () => pick(g) },
      h("span", { class: "tl-card-date" }, g.label, n > 1 ? h("span", { class: "tl-card-n" }, `${n}`) : null),
      h("span", { class: "tl-card-title" }, (first.repeat_unit ? "🔁 " : "") + first.title + (n > 1 ? ` + ${n - 1} weitere` : ""))));
  }

  const scroller = h("div", { class: "tl-scroll", tabIndex: 0, role: "group", "aria-label": "Zeitleiste, mit Pfeiltasten oder Wischen blättern" }, stage);
  scroller.addEventListener("scroll", () => { tlState.scroll = scroller.scrollLeft; }, { passive: true });
  scroller.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight") scroller.scrollBy({ left: 240, behavior: "smooth" });
    if (e.key === "ArrowLeft") scroller.scrollBy({ left: -240, behavior: "smooth" });
  });
  // Mit der Maus ziehen (Touch scrollt von selbst)
  let drag = null, moved = false;
  scroller.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" && e.button === 0) { drag = { x: e.clientX, left: scroller.scrollLeft }; moved = false; } });
  scroller.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 4) { moved = true; scroller.classList.add("dragging"); }
    if (moved) scroller.scrollLeft = drag.left - dx;
  });
  const endDrag = () => { drag = null; scroller.classList.remove("dragging"); };
  scroller.addEventListener("pointerup", endDrag);
  scroller.addEventListener("pointerleave", endDrag);
  scroller.addEventListener("click", (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);

  const todayBtn = h("button", { type: "button", class: "chip", onClick: () => scroller.scrollTo({ left: Math.max(0, TL_X0 - 90), behavior: "smooth" }) }, "Heute");
  const zoomBtns = TL_ZOOMS.map((z) => h("button", { type: "button", class: "chip", "aria-pressed": String(z.key === zoom.key),
    onClick: () => { tlState.zoom = z.key; tlState.scroll = null; renderDash(); } }, z.label));
  const card = dashCard("Zeitleiste",
    h("div", { class: "tl-controls" }, h("div", { class: "tl-zoom" }, ...zoomBtns), todayBtn),
    scroller, panel,
    beyond ? h("p", { class: "hint" }, `${beyond} ${beyond === 1 ? "weitere Aufgabe liegt" : "weitere Aufgaben liegen"} weiter in der Zukunft. Mit „Jahr“ siehst du mehr.`) : null,
    h("button", { type: "button", class: "btn small ghost dash-more", onClick: () => goTasks({ type: "open" }) }, "Alle offenen Aufgaben →"));
  paintPanel();
  return card;
}

// Ring: offene Aufgaben je Area. Ein Segment antippen zeigt die Aufgaben dieser Area.
function areaDonut(parts, total) {
  const R = 46, C = 2 * Math.PI * R;
  const svg = svgEl("svg", { viewBox: "0 0 120 120", class: "donut", role: "img", "aria-label": `${total} offene Aufgaben nach Area und Ressource` },
    svgEl("circle", { cx: 60, cy: 60, r: R, class: "donut-bg" }));
  let acc = 0;
  for (const p of parts) {
    const len = (p.n / total) * C;
    const seg = svgEl("circle", {
      cx: 60, cy: 60, r: R, class: "donut-seg" + p.color, transform: "rotate(-90 60 60)",
      "stroke-dasharray": `${Math.max(len - (parts.length > 1 ? 1.5 : 0), 0.5)} ${C}`, "stroke-dashoffset": String(-acc),
      tabindex: "0", role: "button", "aria-label": `${p.name}: ${p.n} offen`,
    }, svgEl("title", {}, `${p.name}: ${p.n}`));
    const go = () => goTasks(p.res ? { type: "resource", resourceId: p.id } : { type: "area", areaId: p.id });
    seg.addEventListener("click", go);
    seg.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    svg.append(seg);
    acc += len;
  }
  return svg;
}

// Kennzahlen-Kachel; mit go = anklickbar, sonst nur Anzeige
function kpiTile(label, n, sub, cls, go) {
  return h(go ? "button" : "div", { ...(go ? { type: "button", onClick: go } : {}), class: "kpi " + cls },
    h("span", { class: "kpi-n" }, String(n)), h("span", { class: "kpi-l" }, label), sub ? h("span", { class: "kpi-s" }, sub) : null);
}

// Vier Kacheln zu den Fälligkeiten (Übersicht und Aufgabenliste)
function taskKpis() {
  const today = iso(startOfToday());
  const count = { overdue: 0, today: 0, week: 0, later: 0, none: 0 };
  for (const t of openTasks) count[dueBucket(t, today)]++;
  return h("div", { class: "kpis" },
    kpiTile("Heute fällig", count.today, count.today ? "" : "Nichts für heute", "bk-today", () => goTasks({ type: "bucket", bucket: "today" })),
    kpiTile("Überfällig", count.overdue, count.overdue ? "Hier zuerst ansehen" : "Alles im Plan", "bk-overdue" + (count.overdue ? " alert" : ""), () => goTasks({ type: "bucket", bucket: "overdue" })),
    kpiTile("Diese Woche", count.week, "bis Sonntag", "bk-week", () => goTasks({ type: "bucket", bucket: "week" })),
    kpiTile("Offen gesamt", openTasks.length, count.none ? `${count.none} ohne Datum` : "Alle haben ein Datum", "bk-all", () => goTasks({ type: "open" })));
}

// Area-Karte (Übersicht und Areas-Seite)
function areaCardNode(a, today = iso(startOfToday())) {
  const mine = openTasks.filter((t) => t.area_id === a.id);
  const late = mine.filter((t) => dueBucket(t, today) === "overdue").length;
  const nn = notes.filter((x) => x.area_id === a.id).length;
  return h("button", { type: "button", class: "area-card" + areaColor(a.id), onClick: () => goArea(a.id) },
    h("span", { class: "ac-name" }, h("span", { class: "dot" }), a.name),
    h("span", { class: "ac-num" }, String(mine.length), h("small", {}, " offen")),
    h("span", { class: "ac-sub" }, nn === 0 ? "Keine Notizen" : `${nn} ${nn === 1 ? "Notiz" : "Notizen"}`, late ? h("span", { class: "badge overdue" }, `${late} überfällig`) : null));
}

function renderDash() {
  const d = ui.dash;
  if (!d) return;
  const today = iso(startOfToday());
  const hour = new Date().getHours();
  const greet = hour < 11 ? "Guten Morgen" : hour < 18 ? "Guten Tag" : "Guten Abend";
  const dateText = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" }).format(new Date());

  const count = { overdue: 0, today: 0, week: 0, later: 0, none: 0 };
  for (const t of openTasks) count[dueBucket(t, today)]++;
  const total = openTasks.length;

  // Kopf
  const head = h("div", { class: "dash-head" },
    h("div", {}, h("p", { class: "dash-greet" }, greet), h("p", { class: "hint" }, dateText),
      (() => { // Erinnerung, wenn die letzte Sicherung 30 Tage oder länger her ist
        const age = backupAgeDays();
        return age === null || age >= 30
          ? h("button", { type: "button", class: "btn small ghost backup-nudge", onClick: openBackupDialog }, age === null ? "💾 Noch keine Sicherung – jetzt sichern" : `💾 Letzte Sicherung vor ${age} Tagen – jetzt sichern`)
          : null;
      })()),
    h("button", { type: "button", class: "btn primary dash-new", onClick: () => openNewTaskDialog() }, "+ Neue Aufgabe"));

  const kpis = taskKpis();

  // Ring und Liste je Area
  const parts = [
    ...areas.map((a) => ({ id: a.id, name: a.name, color: areaColor(a.id), n: openTasks.filter((t) => t.area_id === a.id).length })),
    ...(FEATURES.resources ? resources.map((r) => ({ id: r.id, res: true, name: "◆ " + r.name, color: " ac ac-r", n: openTasks.filter((t) => t.resource_id === r.id).length })) : []),
  ].filter((p) => p.n > 0).sort((a, b) => b.n - a.n);
  const donutCard = dashCard(FEATURES.resources ? "Offene Aufgaben je Area und Ressource" : "Offene Aufgaben je Area",
    total ? h("div", { class: "donut-wrap" },
      h("div", { class: "donut-box" }, areaDonut(parts, total),
        h("div", { class: "donut-mid" }, h("strong", {}, String(total)), h("span", {}, "offen"))),
      h("ul", { class: "legend" }, ...parts.map((p) => h("li", {},
        h("button", { type: "button", class: "legend-row" + p.color, onClick: () => goTasks(p.res ? { type: "resource", resourceId: p.id } : { type: "area", areaId: p.id }) },
          h("span", { class: "dot" }), h("span", { class: "lname" }, p.name), h("span", { class: "lnum" }, String(p.n)))))))
      : h("p", { class: "hint dash-empty" }, "Keine offenen Aufgaben. 🎉"));

  // Fälligkeit als Balken
  const dueCard = dashCard("Fälligkeit",
    total ? h("div", {},
      h("div", { class: "stack", role: "group", "aria-label": "Fälligkeit der offenen Aufgaben" },
        ...BUCKETS.filter(([k]) => count[k] > 0).map(([k, label]) => h("button", {
          type: "button", class: "stack-seg bk-" + k, style: `flex-grow:${count[k]}`, title: `${label}: ${count[k]}`,
          onClick: () => goTasks({ type: "bucket", bucket: k }),
        }, String(count[k])))),
      h("ul", { class: "stack-legend" }, ...BUCKETS.map(([k, label]) => h("li", {},
        h("button", { type: "button", class: "legend-row bk-" + k, disabled: !count[k], onClick: () => goTasks({ type: "bucket", bucket: k }) },
          h("span", { class: "dot" }), h("span", { class: "lname" }, label), h("span", { class: "lnum" }, String(count[k])))))))
      : h("p", { class: "hint dash-empty" }, "Keine offenen Aufgaben."));

  // Erledigt in den letzten 7 Tagen (aus den zuletzt erledigten Aufgaben)
  const days = Array.from({ length: 7 }, (_, i) => addDays(startOfToday(), i - 6));
  const doneBy = Object.fromEntries(days.map((x) => [iso(x), 0]));
  for (const t of doneTasks) { if (t.completed_at) { const k = iso(new Date(t.completed_at)); if (k in doneBy) doneBy[k]++; } }
  const max = Math.max(1, ...Object.values(doneBy));
  const sum = Object.values(doneBy).reduce((a, b) => a + b, 0);
  const doneCard = dashCard("Erledigt in 7 Tagen",
    h("button", { type: "button", class: "bars", "aria-label": `${sum} Aufgaben in 7 Tagen erledigt, Liste öffnen`, onClick: () => goTasks({ type: "done" }) },
      ...days.map((x) => { const n = doneBy[iso(x)]; return h("span", { class: "bar-col" + (iso(x) === today ? " today" : "") },
        h("span", { class: "bar-n" }, n ? String(n) : ""),
        h("span", { class: "bar-track" }, h("span", { class: "bar-fill", style: `height:${Math.round((n / max) * 100)}%` })),
        h("span", { class: "bar-l" }, new Intl.DateTimeFormat("de-DE", { weekday: "short" }).format(x).replace(".", ""))); })),
    h("p", { class: "hint" }, sum ? `${sum} erledigt in den letzten 7 Tagen` : "In den letzten 7 Tagen wurde nichts abgehakt."));

  // Areas als Karten
  const areaCards = dashCard("Areas",
    areas.length ? h("div", { class: "dash-areas" }, ...areas.map((a) => areaCardNode(a, today)))
      : h("p", { class: "hint dash-empty" }, "Noch keine Areas."));

  // Ressourcen als Karten (nur aktive)
  const activeRes = FEATURES.resources ? resources.filter((r) => !r.archived_at) : [];
  const resCards = activeRes.length ? dashCard("Ressourcen",
    h("div", { class: "dash-areas" }, ...activeRes.map((r) => resourceCardNode(r, today))),
    h("button", { type: "button", class: "btn small ghost dash-more", onClick: () => setPage("resources") }, "Alle Ressourcen →")) : null;

  // Listen: jetzt wichtig, neueste Notizen
  const urgent = openTasks.filter((t) => ["overdue", "today"].includes(dueBucket(t, today)) || t.priority === 2).sort(compareOpen).slice(0, 6);
  const urgentCard = dashCard("Jetzt wichtig",
    urgent.length ? h("ul", { class: "list t-tasks" }, thead(["", "Name", "Zuordnung", "Fällig", "Dringlichkeit", COL_TAGS]), ...urgent.map(taskRow))
      : h("p", { class: "hint dash-empty" }, "Nichts Dringendes. 🎉"),
    h("button", { type: "button", class: "btn small ghost dash-more", onClick: () => goTasks({ type: "open" }) }, "Alle offenen Aufgaben →"));
  const latest = areaNotes().sort((a, b) => (b.pinned_at ? 1 : 0) - (a.pinned_at ? 1 : 0) || (a.updated_at < b.updated_at ? 1 : -1)).slice(0, 5);
  const notesCard = dashCard("Neueste Notizen",
    latest.length ? h("ul", { class: "list t-notes" }, thead(["", "Name", "Zuordnung", COL_TAGS, "Geändert"]), ...latest.map(noteRow))
      : h("p", { class: "hint dash-empty" }, "Noch keine Notizen."),
    h("button", { type: "button", class: "btn small ghost dash-more", onClick: () => setPage("notes") }, "Alle Notizen →"));

  // Reihenfolge: zuerst, was jetzt zu tun ist; die Diagramme lassen sich einklappen (auf dem Handy standardmäßig zu)
  const summary = h("summary", {}, "Diagramme: Areas, Fälligkeit, erledigt");
  const fold = h("details", { class: "dash-fold", open: dashFold ?? window.matchMedia("(min-width: 900px)").matches },
    summary, h("div", { class: "dash-grid" }, donutCard, h("div", { class: "dash-col" }, dueCard, doneCard)));
  summary.addEventListener("click", () => {
    dashFold = !fold.open; // das Klicken schaltet erst danach um
    try { localStorage.setItem("dashFold", dashFold ? "1" : "0"); } catch { /* ohne Speicher weiter */ }
  });
  d.replaceChildren(head, kpis, urgentCard, fold, timelineCard(today), areaCards, resCards, notesCard);
  // Zeitleiste erst jetzt scrollen (sie hängt nun in der Seite): zuletzt gewählte Stelle, sonst Anfang mit Überfälligem und heute
  const tl = d.querySelector(".tl-scroll");
  if (tl) tl.scrollLeft = tlState.scroll ?? 0;
}

// ---------- Umschalter Aufgaben / Notizen ----------
function renderTabs() {
  if (!ui.tabs) return;
  // Navigation: auf breiten Bildschirmen eine Liste in der Seitenleiste, auf dem Handy ein Umschalter
  const nav = [
    ["dash", "▦", "Übersicht", 0],
    ["tasks", "✓", "Aufgaben", openTasks.length],
    ["notes", "✎", "Notizen", areaNotes().length],
    FEATURES.projects && ["projects", "▸", "Projekte", projects.filter((p) => !p.archived_at).length],
    ["areas", "◎", "Areas", areas.length],
    FEATURES.resources && ["resources", "◆", "Ressourcen", resources.filter((r) => !r.archived_at).length],
  ].filter(Boolean);
  ui.tabs.replaceChildren(...nav.map(([key, icon, label, count]) => h("button", {
    type: "button", role: "tab", class: "seg-btn", "aria-selected": String(page === key),
    onClick: () => setPage(key),
  }, h("span", { class: "nav-icon", "aria-hidden": "true" }, icon), label,
    count ? h("span", { class: "count" }, String(count)) : null)));
  const cur = nav.find((x) => x[0] === page) ?? nav[0];
  ui.title.replaceChildren(h("span", { class: "page-icon", "aria-hidden": "true" }, cur[1]), cur[2]);
  if (ui.banner) {
    ui.banner.hidden = !offline;
    if (offline) {
      const when = dataTime ? new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(dataTime)) : "";
      ui.banner.textContent = `Keine Verbindung. ${when ? "Du siehst den Stand von " + when + ". " : ""}Ändern geht erst wieder mit Internet.`;
    }
  }
  ui.dashPage.hidden = isSearching() || page !== "dash";
  ui.tasksPage.hidden = isSearching() || page !== "tasks";
  ui.notesPage.hidden = isSearching() || page !== "notes";
  ui.projectsPage.hidden = isSearching() || page !== "projects";
  ui.areasPage.hidden = isSearching() || page !== "areas";
  ui.resourcesPage.hidden = isSearching() || page !== "resources";
  // Runder Plus-Knopf (nur auf dem Handy): neue Aufgabe, im Reiter Notizen eine neue Notiz
  if (ui.fab) {
    const canTask = areas.length > 0 || (FEATURES.resources && resources.length > 0);
    ui.fab.hidden = !(page === "notes" ? areas.length > 0 && !notesError : ["dash", "tasks"].includes(page) && canTask);
    ui.fab.setAttribute("aria-label", page === "notes" ? "Neue Notiz" : "Neue Aufgabe");
  }
  renderSearch();
}

function setPage(p) {
  page = p;
  clearSearch();
  try { localStorage.setItem("page", p); } catch { /* ohne Speicher weiter */ }
  renderTabs();
}

// ---------- Hauptansicht ----------
function showApp() {
  appMounted = true;
  ui = {
    filters: h("nav", { class: "filters", "aria-label": "Ansicht" }),
    list: h("ul", { class: "list t-tasks" }),
    newTask: h("button", { type: "button", class: "btn primary big-new", onClick: () => openNewTaskDialog() }, "+ Neue Aufgabe"),
    title: h("h1", {}, "Übersicht"),
    tabs: h("div", { class: "seg", role: "tablist", "aria-label": "Bereich" }),
    dash: h("div", { class: "dash" }),
    notes: buildNotesPage(),
    projects: buildProjectsPage(),
    areas: buildAreasPage(),
    resources: buildResourcesPage(),
    search: buildSearch(),
  };
  ui.banner = h("div", { class: "offline-banner", role: "status", hidden: true });
  ui.fab = h("button", { type: "button", class: "fab", "aria-label": "Neu anlegen", onClick: () => (page === "notes" ? openNewNoteDialog() : openNewTaskDialog()) }, "+");
  ui.dashPage = ui.dash;
  ui.taskKpis = h("div");
  ui.tasksPage = h("section", { class: "page-stack" }, ui.taskKpis, ui.newTask, h("section", { class: "card dash-card list-card" }, ui.filters, ui.list));
  ui.notesPage = ui.notes.el;
  ui.projectsPage = ui.projects.el;
  ui.areasPage = ui.areas.el;
  ui.resourcesPage = ui.resources.el;

  // Seitenleiste (auf dem Handy oben) und Inhalt
  root.replaceChildren(h("div", { class: "layout" },
    h("aside", { class: "side" },
      h("div", { class: "brand" }, h("span", { class: "brand-icon", "aria-hidden": "true" }, "✓"), "Aufgaben",
        h("span", { class: "version", title: "Version der App" }, "v" + APP_VERSION)),
      h("div", { class: "side-actions" },
        FEATURES.tags ? h("button", { type: "button", class: "btn small ghost", onClick: openTagsDialog }, "Tags") : null,
        h("button", { type: "button", class: "btn small ghost", onClick: openPushDialog, title: "Morgen-Übersicht als Mitteilung" }, "🔔"),
        h("button", { type: "button", class: "btn small ghost", onClick: openBackupDialog, title: "Alle Daten als Datei sichern" }, "💾 Sichern"),
        h("button", { type: "button", class: "btn small ghost", onClick: () => sb.auth.signOut() }, "Abmelden")),
      ui.search.bar,
      ui.tabs),
    h("main", { class: "main" },
      ui.banner,
      h("header", { class: "page-head" }, ui.title),
      ui.dashPage, ui.tasksPage, ui.notesPage, ui.projectsPage, ui.areasPage, ui.resourcesPage, ui.search.page),
    ui.fab));
  renderTabs();

  load();
}

// ---------- Anmeldung ----------
function showLogin() {
  appMounted = false;
  areas = []; openTasks = []; doneTasks = []; notes = []; tags = []; projects = []; resources = [];
  clearSearch();
  const err = h("p", { class: "error", role: "alert" });
  const email = h("input", { type: "email", class: "field", required: true, autocomplete: "username", placeholder: "E-Mail", "aria-label": "E-Mail" });
  const pass = h("input", { type: "password", class: "field", required: true, autocomplete: "current-password", placeholder: "Passwort", "aria-label": "Passwort" });
  const btn = h("button", { type: "submit", class: "btn primary" }, "Anmelden");

  root.replaceChildren(h("div", { class: "wrap" }, h("div", { class: "login" },
    h("h1", {}, "Aufgaben"), h("p", {}, "Bitte anmelden."),
    h("form", {
      onSubmit: async (e) => {
        e.preventDefault();
        btn.disabled = true;
        err.textContent = "";
        const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pass.value });
        btn.disabled = false;
        if (error) { err.textContent = "E-Mail oder Passwort stimmt nicht."; return; }
        if (!appMounted) showApp();
      },
    }, email, pass, err, btn))));
}

// ---------- Start ----------
// Ohne Internet kann die Anmeldung nicht erneuert werden. War vorher jemand angemeldet und gibt es eine Kopie, startet die App im Ansehen-Modus.
async function canStartOffline(error) {
  const netIssue = !navigator.onLine || /fetch|network|retry/i.test(`${error?.name ?? ""} ${error?.message ?? ""}`);
  return netIssue && !!(await idbGet("snapshot"));
}

async function start() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

  const { data, error } = await sb.auth.getSession();
  if (data.session) showApp();
  else if (await canStartOffline(error)) showApp();   // ohne Netz lässt sich die Anmeldung nicht erneuern: gespeicherte Kopie zeigen
  else showLogin();

  // Hinweis: Hier keine Supabase-Aufrufe direkt ausführen (Verklemmungsgefahr), daher setTimeout.
  sb.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") { idbDel("snapshot"); setTimeout(showLogin, 0); }
    else if (session && !appMounted) setTimeout(showApp, 0);
  });

  // Beim Zurückkehren in die App frisch laden, damit Mac und Handy synchron bleiben.
  document.addEventListener("visibilitychange", () => { if (!document.hidden && appMounted) load(); });
  window.addEventListener("online", () => { if (appMounted) load(); });
  window.addEventListener("offline", () => { if (appMounted) { offline = true; renderTabs(); } });
}

start();
