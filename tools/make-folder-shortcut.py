#!/usr/bin/env python3
"""Erzeugt den Mac-Kurzbefehl "Ordner öffnen" (enthält keine Geheimnisse).

Die App ruft ihn mit dem Pfad als Text auf (shortcuts://run-shortcut?...). Der Kurzbefehl öffnet
den Ordner im Finder, aber nur, wenn es ein vorhandener Ordner im Benutzerordner ist (keine Programme).

Aufruf:  python3 tools/make-folder-shortcut.py [Ausgabedatei]
Danach wird die Datei mit "shortcuts sign" signiert (Voraussetzung für den Import am Mac).
"""
import plistlib
import subprocess
import sys
import tempfile
from pathlib import Path

NAME = "Ordner öffnen"
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / ".para-system" / f"{NAME}.shortcut"

SCRIPT = r'''p="$1"
case "$p" in
  "~") p="$HOME" ;;
  "~/"*) p="$HOME/${p#\~/}" ;;
esac
case "$p" in
  *..*|*.app|*.app/*) echo "Pfad nicht erlaubt: $p" >&2; exit 1 ;;
  "$HOME"|"$HOME"/*) ;;
  *) echo "Nur Ordner im Benutzerordner sind erlaubt: $p" >&2; exit 1 ;;
esac
if [ -d "$p" ]; then
  open "$p"
else
  echo "Ordner nicht gefunden: $p" >&2
  exit 1
fi
'''

workflow = {
    "WFWorkflowClientVersion": "2700",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 4282601983, "WFWorkflowIconGlyphNumber": 59511},
    "WFWorkflowImportQuestions": [],
    "WFWorkflowTypes": [],
    "WFWorkflowInputContentItemClasses": ["WFStringContentItem"],
    "WFWorkflowActions": [{
        "WFWorkflowActionIdentifier": "is.workflow.actions.runshellscript",
        "WFWorkflowActionParameters": {
            "Script": SCRIPT,
            "Shell": "/bin/zsh",
            "InputMode": "as arguments",
            "Input": {"Value": {"Type": "ExtensionInput"}, "WFSerializationType": "WFTextTokenAttachment"},
            "ShowWhenRun": False,
        },
    }],
}

OUT.parent.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as d:
    raw = Path(d) / "raw.shortcut"
    raw.write_bytes(plistlib.dumps(workflow, fmt=plistlib.FMT_BINARY))
    OUT.unlink(missing_ok=True)
    subprocess.run(["shortcuts", "sign", "--mode", "anyone", "--input", str(raw), "--output", str(OUT)], check=True)
print("Fertig:", OUT)
