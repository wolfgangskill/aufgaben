#!/usr/bin/env python3
"""Notion-Export (ZIP mit Markdown-Seiten) -> fehlende Texte zu den schon importierten OFFENEN Einträgen ergänzen.

  python3 -I tools/notion-import-details.py ZIPDATEI            # nur prüfen (schreibt nichts), zeigt Zahlen
  python3 -I tools/notion-import-details.py ZIPDATEI --trocken  # fragt die App, was geändert würde (schreibt nichts)
  python3 -I tools/notion-import-details.py ZIPDATEI --senden   # schickt an die Funktion import-details

Aufgaben bekommen den Text in "Details" (höchstens 5000 Zeichen), Notizen hängen ihn unter die erste Zeile.
Unterseiten (Notion-Unterordner) werden unter eigenen Überschriften angehängt. Bilder und Dateien werden NICHT übernommen.
Gefunden werden die Einträge in der App über Titel + Erstellzeit (wie beim ersten Import). Ein zweiter Lauf ändert nichts.
Der geheime Code liegt in ~/.para-system/capture-token (nie im Repository).
Die Daten laufen direkt von diesem Rechner zu Supabase.
"""
import csv, io, json, re, subprocess, sys, tempfile, zipfile, collections, datetime
from pathlib import Path
from urllib.parse import unquote
from zoneinfo import ZoneInfo

URL = "https://tcomtfatamjlwiwwlpgu.supabase.co/functions/v1/import-details"
BASE = "ORGA Databases/Tasks Notes DATABASE/"
MAX_DETAILS = 5000
MAX_NOTE = 20000
MONTHS = {m: i for i, m in enumerate(["January", "February", "March", "April", "May", "June", "July",
                                      "August", "September", "October", "November", "December"], 1)}
ID = re.compile(r" ([0-9a-f]{32})$")


def norm(s):
    s = s.lower().replace("ä", "a").replace("ö", "o").replace("ü", "u").replace("ß", "ss")
    return re.sub(r"[^a-z0-9]", "", s)


def parse_created(s):
    m = re.match(r"(\w+) (\d+), (\d{4}) (\d+):(\d{2}) (AM|PM)", s or "")
    if not m:
        return None
    mon, d, y, h, mi, ap = m.groups()
    h = int(h) % 12 + (12 if ap == "PM" else 0)
    return datetime.datetime(int(y), MONTHS[mon], int(d), h, int(mi), tzinfo=ZoneInfo("Europe/Berlin")).isoformat()


def split_page(text):
    """Markdown-Seite -> (Titel, Eigenschaften, Text)."""
    lines = text.replace("\r\n", "\n").split("\n")
    title = ""
    if lines and lines[0].startswith("# "):
        title = lines[0][2:].strip()
        lines = lines[1:]
    while lines and not lines[0].strip():
        lines = lines[1:]
    props = {}
    i = 0
    while i < len(lines) and lines[i].strip():
        m = re.match(r"^([^:\n]{1,40}): ?(.*)$", lines[i])
        if not m:
            break
        props[m.group(1).strip()] = m.group(2).strip()
        i += 1
    if i < len(lines) and lines[i].strip():     # kein Eigenschaftenblock: alles ist Text
        props, i = {}, 0
    return title, props, "\n".join(lines[i:]).strip()


def clean(text, stats):
    """Notion-Markdown -> das, was die App darstellen kann."""
    def img(m):
        stats["images"] += 1
        return ""
    text = re.sub(r"^!\[[^\]]*\]\([^)]*\)\s*$", img, text, flags=re.M)
    def link(m):
        label, target = m.group(1), m.group(2)
        if re.match(r"https?://(www\.)?notion\.(so|com)/", target) or not re.match(r"[a-z]+://", target):
            stats["notion_links"] += 1
            return label
        return f"{label} – {target}" if label.strip() and label.strip() != target else target
    text = re.sub(r"\[([^\]]*)\]\(([^)]*)\)", link, text)
    text = re.sub(r"^(\s*)- \[x\] ", r"\1- ✓ ", text, flags=re.M | re.I)
    text = re.sub(r"^(\s*)- \[ \] ", r"\1- ", text, flags=re.M)
    if re.search(r"^\s*\|.*\|\s*$", text, flags=re.M):
        stats["tables"] += 1
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def read(zip_path):
    z = zipfile.ZipFile(zip_path)
    names = z.namelist()
    csv_name = next(n for n in names if n.startswith("ORGA Databases/") and n.endswith("_all.csv") and n.count("/") == 1)
    rows = list(csv.DictReader(io.StringIO(z.read(csv_name).decode("utf-8-sig"))))
    return z, names, rows


def build(zip_path):
    z, names, rows = read(zip_path)
    open_rows = [r for r in rows if r.get("Done", "").strip().lower() == "no" and r.get("Name", "").strip()]
    # Seiten oben im Ordner: nach Titel (aus der ersten Zeile) ablegen
    pages = collections.defaultdict(list)
    for n in names:
        if n.startswith(BASE) and n.endswith(".md") and "/" not in n[len(BASE):]:
            title, props, text = split_page(z.read(n).decode("utf-8"))
            pages[norm(title)].append((n, title, props, text))

    def children(folder):
        """Unterseiten in einem Ordner (und deren Unterseiten), in Dateinamen-Reihenfolge."""
        out = []
        direct = sorted(n for n in names if n.startswith(folder) and n.endswith(".md") and "/" not in n[len(folder):])
        for n in direct:
            title, props, text = split_page(z.read(n).decode("utf-8"))
            sub = folder + ID.sub("", n[len(folder):-3]) + "/"
            out.append((title, text, children(sub)))
        return out

    def render(items, level, stats):
        parts = []
        for title, text, sub in items:
            parts.append("#" * min(level, 3) + " " + (title or "Unterseite"))
            body = clean(text, stats)
            if body:
                parts.append(body)
            stats["subpages"] += 1
            if sub:
                parts.append(render(sub, level + 1, stats))
        return "\n\n".join(p for p in parts if p)

    def media_in(folder):
        return [n for n in names if n.startswith(folder) and not n.endswith((".md", ".csv"))]

    result, problems = [], collections.Counter()
    for r in open_rows:
        key = norm(r["Name"])
        cands = pages.get(key, [])
        if len(cands) > 1:   # gleiche Titel: nach Eigenschaften unterscheiden
            def props_match(p):
                areas = re.sub(r"\s*\(https?://[^)]*\)", "", p.get("Areas", ""))
                return (p.get("Kind of Note", "").lower() == r.get("Kind of Note", "").lower()
                        and p.get("Due", p.get("Due ", "")).strip() == r.get("Due ", "").strip()
                        and norm(areas) == norm(r.get("Areas", "")))
            cands = [c for c in cands if c[2].get("Done", "").strip().lower() == "no"] or cands   # nur die offene Seite
            narrowed = [c for c in cands if props_match(c[2])]
            cands = narrowed or cands
            if len({c[3] for c in cands}) == 1:
                cands = cands[:1]
        if len(cands) != 1:
            problems["ohne eindeutige Seite" if not cands else "mehrdeutig"] += 1
            continue
        n, title, props, text = cands[0]
        stats = collections.Counter()
        folder = n[:-3] if False else BASE + ID.sub("", n[len(BASE):-3]) + "/"
        body = clean(text, stats)
        subs = children(folder)
        if subs:
            body = (body + "\n\n" if body else "") + render(subs, 2, stats)
        link = props.get("URL", "").strip()
        if link:
            body = ("Link: " + link + ("\n\n" + body if body else ""))
        media = media_in(folder) + [m for m in names if m.startswith(folder) and not m.endswith((".md", ".csv"))]
        stats["media_files"] = len(set(media))
        kind = "note" if r.get("Kind of Note", "").strip().lower() == "note" else "task"
        limit = MAX_NOTE - len(r["Name"].strip()) - 2 if kind == "note" else MAX_DETAILS
        if len(body) > limit:        # an einer Unterseiten-Grenze kürzen, nichts mitten im Satz abschneiden
            note = "\n\n(Weitere Unterseiten waren zu lang und wurden nicht übernommen.)"
            kept = ""
            for sec in re.split(r"\n\n(?=#{2,3} )", body):
                if len(kept) + len(sec) + 2 + len(note) > limit:
                    break
                kept += ("\n\n" if kept else "") + sec
            body = (kept or body[:limit - len(note)]) + note
            stats["truncated"] = 1
        result.append({"kind": kind, "title": r["Name"].strip(), "created": parse_created(r.get("Created time", "")),
                       "text": body, "stats": dict(stats)})
    return open_rows, result, problems


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        sys.exit(__doc__)
    open_rows, items, problems = build(args[0])
    with_text = [i for i in items if i["text"]]
    tot = collections.Counter()
    for i in items:
        tot.update(i["stats"])
    print(f"{len(open_rows)} offene Einträge im Export; {len(items)} eindeutig zugeordnet; Probleme: {dict(problems) or 'keine'}")
    print(f"{len(with_text)} davon haben Text ({sum(i['kind']=='task' for i in with_text)} Aufgaben, "
          f"{sum(i['kind']=='note' for i in with_text)} Notizen); {len(items)-len(with_text)} haben keinen Text")
    print(f"gekürzt, weil zu lang: {sum(1 for i in items if i['stats'].get('truncated'))}; längster Text {max([len(i['text']) for i in items] or [0])} Zeichen")
    print(f"Unterseiten übernommen: {tot['subpages']}; Notion-Links zu Text gemacht: {tot['notion_links']}; "
          f"Bilder-Zeilen entfernt: {tot['images']}; Seiten mit Tabellen: {tot['tables']}; "
          f"Einträge mit Bild/Datei im Ordner (nicht übernommen): {sum(1 for i in items if i['stats'].get('media_files'))}")
    if "--senden" not in sys.argv and "--trocken" not in sys.argv:
        print("\n(Nur geprüft, nichts gesendet. Zum Senden: --senden)")
        return
    token = (Path.home() / ".para-system" / "capture-token").read_text().strip()
    payload = [{"kind": i["kind"], "title": i["title"], "created": i["created"],
                "text": i["text"]} for i in with_text]
    totals = collections.Counter()
    with tempfile.NamedTemporaryFile("w", suffix=".hdr") as hdr:
        hdr.write(f"x-capture-token: {token}\n"); hdr.flush()
        for k in range(0, len(payload), 20):
            r = subprocess.run(["curl", "-sS", "--max-time", "120", "-X", "POST", "-H", "content-type: application/json",
                                "-H", "@" + hdr.name, "--data-binary", "@-", URL],
                               input=json.dumps({"items": payload[k:k + 20], "dry": "--trocken" in sys.argv}).encode(), capture_output=True)
            out = r.stdout.decode() or r.stderr.decode()
            try:
                res = json.loads(out)
            except ValueError:
                sys.exit("Unerwartete Antwort: " + out[:200])
            if "error" in res:
                sys.exit("Fehler: " + str(res["error"])[:200])
            totals.update(res)
    print("Fertig:", dict(totals))


main()
