// Service Worker: hält die App-Dateien als Reserve bereit, damit die App auch ohne Netz startet.
// Mit Internet gilt immer: zuerst beim Server nachfragen (frische Version), der Speicher ist nur die Reserve.
// Daten (Aufgaben, Notizen) kommen immer frisch von Supabase und werden hier NICHT zwischengespeichert.
// Nach jeder Änderung an den App-Dateien die Zahl in CACHE und in app.js (APP_VERSION) erhöhen.
const CACHE = "aufgaben-v47";
const SHELL = [
  "./",
  "index.html",
  "style.css",
  "config.js",
  "app.js",
  "vendor/supabase.js",
  "manifest.webmanifest",
  "icons/icon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
];

// Beim Installieren die Dateien wirklich vom Server holen (cache: "reload"), nicht aus dem 10-Minuten-Speicher des Geräts.
self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => Promise.all(SHELL.map(async (url) => {
        const res = await fetch(new Request(url, { cache: "reload" }));
        if (!res.ok) throw new Error("Nicht ladbar: " + url);
        await cache.put(url, res);
      })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Server zuerst (mit Nachfrage, ob sich etwas geändert hat). Ohne Netz oder nach 4 Sekunden Wartezeit: gespeicherte Datei.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([
        fetch(req.url, { cache: "no-cache" }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("Zeitüberschreitung")), 4000)),
      ]);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch {
      return (await cache.match(req)) || Response.error();
    }
  })());
});

// Mitteilungen (Morgen-Übersicht): Der Server schickt { title, body, url }. Antippen öffnet die App.
self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : "" }; }
  event.waitUntil(self.registration.showNotification(data.title || "Aufgaben", {
    body: data.body || "",
    icon: "icons/icon-192.png",
    badge: "icons/icon-192.png",
    tag: data.tag || "daily-digest",
    renotify: true,
    data: { url: data.url || "./" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) { if ("focus" in c) { await c.focus(); return; } }
    await self.clients.openWindow(event.notification.data?.url || "./");
  })());
});
