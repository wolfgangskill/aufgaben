#!/usr/bin/env python3
"""Erzeugt den Kurzbefehl "Neue Erfassung" (Mac und iPhone): erst Aufgabe oder Notiz wählen, dann Text und Area.

Ablauf im Kurzbefehl: Aufgabe oder Notiz wählen -> Text eingeben -> Areas vom Server holen -> Area wählen -> senden -> Meldung zeigen.
Der geheime Capture-Code wird beim Erzeugen aus ~/.para-system/capture-token gelesen und steckt danach NUR in der
erzeugten Datei (nie im Repo). Wird der Code erneuert, diesen Befehl erneut ausführen und den Kurzbefehl neu importieren.

Aufruf:  python3 tools/make-capture-shortcut.py [Ausgabedatei]
"""
import plistlib
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

NAME = "Neue Erfassung"
BASE = "https://tcomtfatamjlwiwwlpgu.supabase.co/functions/v1/capture"
TOKEN = (Path.home() / ".para-system" / "capture-token").read_text().strip()
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / ".para-system" / f"{NAME}.shortcut"
OBJ = "￼"  # Platzhalter für eine eingesetzte Variable


def new_id():
    return str(uuid.uuid4()).upper()


def out_ref(uid, name):
    return {"Type": "ActionOutput", "OutputUUID": uid, "OutputName": name}


def attachment(uid, name):
    return {"Value": out_ref(uid, name), "WFSerializationType": "WFTextTokenAttachment"}


def text_token(string, refs=None):
    return {"Value": {"string": string, "attachmentsByRange": refs or {}}, "WFSerializationType": "WFTextTokenString"}


def dict_value(items):
    return {"Value": {"WFDictionaryFieldValueItems": items}, "WFSerializationType": "WFDictionaryFieldValue"}


def item(key, value):
    return {"WFItemType": 0, "WFKey": text_token(key), "WFValue": value}


headers = dict_value([item("x-capture-token", text_token(TOKEN))])

u_list, u_kind, u_ask, u_get, u_split, u_choose, u_post, u_msg = (new_id() for _ in range(8))

actions = [
    {"WFWorkflowActionIdentifier": "is.workflow.actions.list", "WFWorkflowActionParameters": {
        "UUID": u_list, "WFItems": ["Aufgabe", "Notiz"]}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.choosefromlist", "WFWorkflowActionParameters": {
        "UUID": u_kind, "WFChooseFromListActionPrompt": "Was möchtest du erfassen?", "WFInput": attachment(u_list, "Liste")}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.ask", "WFWorkflowActionParameters": {
        "UUID": u_ask, "WFAskActionPrompt": "Text", "WFInputType": "Text", "WFAllowsMultilineText": True}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl", "WFWorkflowActionParameters": {
        "UUID": u_get, "WFURL": BASE + "?format=text", "WFHTTPMethod": "GET", "WFHTTPHeaders": headers}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.text.split", "WFWorkflowActionParameters": {
        "UUID": u_split, "WFTextSeparator": "New Lines", "text": attachment(u_get, "Inhalt der URL")}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.choosefromlist", "WFWorkflowActionParameters": {
        "UUID": u_choose, "WFChooseFromListActionPrompt": "Area", "WFInput": attachment(u_split, "Geteilter Text")}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl", "WFWorkflowActionParameters": {
        "UUID": u_post, "WFURL": BASE, "WFHTTPMethod": "POST", "WFHTTPHeaders": headers, "WFHTTPBodyType": "JSON",
        "WFJSONValues": dict_value([
            item("kind", text_token(OBJ, {"{0, 1}": out_ref(u_kind, "Ausgewähltes Element")})),
            item("text", text_token(OBJ, {"{0, 1}": out_ref(u_ask, "Bereitgestellte Eingabe")})),
            item("area", text_token(OBJ, {"{0, 1}": out_ref(u_choose, "Ausgewähltes Element")})),
        ])}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.getvalueforkey", "WFWorkflowActionParameters": {
        "UUID": u_msg, "WFDictionaryKey": "message", "WFInput": attachment(u_post, "Inhalt der URL")}},
    {"WFWorkflowActionIdentifier": "is.workflow.actions.notification", "WFWorkflowActionParameters": {
        "WFNotificationActionTitle": "Neue Erfassung",
        "WFNotificationActionBody": text_token(OBJ, {"{0, 1}": out_ref(u_msg, "Wörterbuchwert")})}},
]

workflow = {
    "WFWorkflowClientVersion": "2700",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 4282601983, "WFWorkflowIconGlyphNumber": 59511},
    "WFWorkflowImportQuestions": [],
    "WFWorkflowTypes": [],
    "WFWorkflowInputContentItemClasses": [],
    "WFWorkflowActions": actions,
}

OUT.parent.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as d:
    raw = Path(d) / "raw.shortcut"
    raw.write_bytes(plistlib.dumps(workflow, fmt=plistlib.FMT_BINARY))
    OUT.unlink(missing_ok=True)
    subprocess.run(["shortcuts", "sign", "--mode", "anyone", "--input", str(raw), "--output", str(OUT)], check=True)
OUT.chmod(0o600)
print("Fertig:", OUT)
