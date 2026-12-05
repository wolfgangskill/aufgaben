#!/usr/bin/env python3
"""Notion-Export des Rezeptbuchs (ZIP) -> Ressource mit einer Notiz je Rezept (samt Fotos).

  python3 tools/notion-import-recipes.py ZIPDATEI            # nur prüfen (schreibt nichts)
  python3 tools/notion-import-recipes.py ZIPDATEI --senden   # schickt an die Funktion import-recipes

Fotos werden hier auf dem Rechner verkleinert (längste Seite 1600 Pixel, JPEG), bevor sie hochgeladen werden.
Der geheime Code liegt in ~/.para-system/capture-token (nie im Repository).
Die Daten laufen direkt von diesem Rechner zu Supabase.
"""
import base64, json, re, subprocess, sys, tempfile, zipfile
from pathlib import Path
from urllib.parse import unquote

URL = "https://tcomtfatamjlwiwwlpgu.supabase.co/functions/v1/import-recipes"
RESOURCE = {"name": "Rezeptbuch", "description": "Meine Rezepte (aus Notion übernommen)"}
IMG = re.compile(r"\.(jpe?g|png|webp|gif|heic)$", re.I)

def shrink(data, suffix):
    """Verkleinert mit dem macOS-Programm sips; gibt (Bytes, Dateiendung) zurück."""
    with tempfile.TemporaryDirectory() as d:
        src, dst = Path(d, "in" + suffix), Path(d, "out.jpg")
        src.write_bytes(data)
        r = subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "80", "-Z", "1600", str(src), "--out", str(dst)],
                           capture_output=True)
        if r.returncode != 0 or not dst.exists():
            raise RuntimeError("Bild nicht verkleinert: " + r.stderr.decode()[:200])
        return dst.read_bytes()

def clean_body(text):
    text = re.sub(r"^!\[[^\]]*\]\([^)]*\)\s*$", "", text, flags=re.M)      # Bilder kommen als Anhänge
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()

def build(zip_path):
    z = zipfile.ZipFile(zip_path)
    names = [i.filename for i in z.infolist()]
    recipes = []
    for n in names:
        if n.lower().endswith(".md") and n.count("/") == 2:
            folder = re.sub(r" [0-9a-f]{32}\.md$", "/", n)   # Notion: Ordner heißt wie die Seite, ohne die Kennung
            imgs = [m for m in names if m.startswith(folder) and IMG.search(m)]
            body = clean_body(z.read(n).decode("utf-8"))
            for sub in sorted(m for m in names if m.startswith(folder) and m.lower().endswith(".md")):   # Unterseiten gehören zum Rezept
                body += "\n\n---\n\n" + clean_body(z.read(sub).decode("utf-8"))
            recipes.append((n, body, imgs))
    return z, sorted(recipes)

def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if not args:
        sys.exit(__doc__)
    z, recipes = build(args[0])
    n_img = sum(len(r[2]) for r in recipes)
    print(f"{len(recipes)} Rezepte, {n_img} Fotos, {sum(1 for r in recipes if r[2])} Rezepte mit Foto, "
          f"längster Text {max(len(r[1]) for r in recipes)} Zeichen")
    if any(not r[1] for r in recipes):
        sys.exit("Ein Rezept ist leer – abgebrochen.")
    if "--senden" not in sys.argv:
        print("\n(Nur geprüft, nichts gesendet. Zum Senden: --senden)")
        return
    token = (Path.home() / ".para-system" / "capture-token").read_text().strip()
    ok = skipped = imgs = 0
    with tempfile.NamedTemporaryFile("w", suffix=".hdr") as hdr:
        hdr.write(f"x-capture-token: {token}\n"); hdr.flush()
        for name, body, image_names in recipes:
            images = []
            for k, im in enumerate(image_names, 1):
                suffix = Path(unquote(im)).suffix or ".jpg"
                title = body.split("\n", 1)[0].lstrip("# ").strip()[:40] or "Foto"
                images.append({"name": f"{title} {k}.jpg", "type": "image/jpeg",
                               "b64": base64.b64encode(shrink(z.read(im), suffix)).decode()})
            payload = json.dumps({"resource": RESOURCE, "note": {"body": body, "images": images}})
            r = subprocess.run(["curl", "-sS", "--max-time", "120", "-X", "POST", "-H", "content-type: application/json",
                                "-H", "@" + hdr.name, "--data-binary", "@-", URL], input=payload.encode(), capture_output=True)
            out = r.stdout.decode() or r.stderr.decode()
            try:
                res = json.loads(out)
            except ValueError:
                sys.exit("Unerwartete Antwort: " + out[:200])
            if not res.get("ok"):
                sys.exit("Fehler: " + str(res.get("error"))[:200])
            if res.get("skipped"): skipped += 1
            else: ok += 1; imgs += res.get("images", 0)
    print(f"Fertig: {ok} Rezepte angelegt, {skipped} übersprungen, {imgs} Fotos hochgeladen.")

main()
