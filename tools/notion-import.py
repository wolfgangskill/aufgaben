#!/usr/bin/env python3
"""Notion-Export (ZIP mit CSV) -> Aufgaben und Notizen in die App.

  python3 tools/notion-import.py ZIPDATEI            # nur prüfen (schreibt nichts), zeigt Zahlen
  python3 tools/notion-import.py ZIPDATEI --senden   # schickt an die Funktion import-notion

Es werden nur Einträge mit Done = No übernommen (offene). Es wird nur der Titel übernommen.
Der geheime Code liegt in ~/.para-system/capture-token (nie im Repository).
Die Daten laufen direkt von diesem Rechner zu Supabase.
"""
import csv, io, json, re, sys, zipfile, collections, subprocess, tempfile, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

URL = "https://tcomtfatamjlwiwwlpgu.supabase.co/functions/v1/import-notion"
FALLBACK_AREA = "Unsortiert"
AREA_MAP = {"home (analog&digital)": "Home"}   # Notion-Name (klein) -> Name in der App
IMPORT_TAG = "Notion-Import"
MONTHS = {m: i for i, m in enumerate(["January", "February", "March", "April", "May", "June", "July",
                                      "August", "September", "October", "November", "December"], 1)}

def read_rows(zip_path):
    z = zipfile.ZipFile(zip_path)
    best = []
    for i in z.infolist():
        if i.filename.lower().endswith(".csv"):
            rows = list(csv.DictReader(io.StringIO(z.read(i).decode("utf-8-sig"))))
            if len(rows) > len(best):
                best = rows
    return best

def area_names(cell):
    if not cell.strip():
        return []
    parts = re.split(r",\s*(?=[^,]*\(https?://)", cell)
    return [re.sub(r"\s*\(https?://[^)]*\)", "", p).strip() for p in parts if p.strip()]

def parse_due(s):
    m = re.match(r"\s*(\d{2})/(\d{2})/(\d{4})", s or "")
    return f"{m.group(3)}-{m.group(2)}-{m.group(1)}" if m else None

def parse_created(s):
    m = re.match(r"(\w+) (\d+), (\d{4}) (\d+):(\d{2}) (AM|PM)", s or "")
    if not m:
        return None
    mon, d, y, h, mi, ap = m.groups()
    h = int(h) % 12 + (12 if ap == "PM" else 0)
    dt = datetime.datetime(int(y), MONTHS[mon], int(d), h, int(mi), tzinfo=ZoneInfo("Europe/Berlin"))
    return dt.isoformat()

def build(rows):
    items, areas = [], set()
    for r in rows:
        if r.get("Done", "").strip().lower() != "no" or not r.get("Name", "").strip():
            continue
        names = [AREA_MAP.get(a.lower(), a) for a in area_names(r.get("Areas", ""))]
        area = names[0] if names else FALLBACK_AREA
        tags = [IMPORT_TAG] + [n for n in names[1:] if n != area]
        kind = "note" if r.get("Kind of Note", "").strip().lower() == "note" else "task"
        areas.add(area)
        items.append({"kind": kind, "title": r["Name"].strip(), "area": area,
                      "due": parse_due(r.get("Due ", "")) if kind == "task" else None,
                      "created": parse_created(r.get("Created time", "")), "tags": tags})
    return items, sorted(areas)

def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        sys.exit(__doc__)
    items, areas = build(read_rows(args[0]))
    print(f"{len(items)} Einträge: {sum(i['kind']=='task' for i in items)} Aufgaben, "
          f"{sum(i['kind']=='note' for i in items)} Notizen, "
          f"{sum(bool(i['due']) for i in items)} mit Fälligkeit, {sum(len(i['tags'])>1 for i in items)} mit Zusatz-Tags")
    for a, n in collections.Counter(i["area"] for i in items).most_common():
        print(f"  {a}: {n}")
    if "--senden" not in sys.argv:
        print("\n(Nur geprüft, nichts gesendet. Zum Senden: --senden)")
        return
    # Senden mit curl (nutzt die Zertifikate von macOS; das Python von python.org kennt sie oft nicht).
    token = (Path.home() / ".para-system" / "capture-token").read_text().strip()
    with tempfile.NamedTemporaryFile("w", suffix=".hdr") as hdr:   # Datei ist nur für dich lesbar, Code steht nicht in der Prozessliste
        hdr.write(f"x-capture-token: {token}\n"); hdr.flush()
        r = subprocess.run(["curl", "-sS", "--max-time", "120", "-X", "POST", "-H", "content-type: application/json",
                            "-H", "@" + hdr.name, "--data-binary", "@-", URL],
                           input=json.dumps({"areas": areas, "items": items}).encode(), capture_output=True)
    print(r.stdout.decode() or r.stderr.decode())

main()
