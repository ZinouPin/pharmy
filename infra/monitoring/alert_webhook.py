#!/usr/bin/env python3
# Pharmy — alert webhook receiver (Phase F8.14).
#
# alertmanager speaks Prometheus' webhook format. Discord and Slack
# (legacy) webhooks expect a different JSON shape. This tiny shim:
#
#   1. Receives the Prometheus webhook POST
#   2. Translates each alert into a Discord-compatible embed
#   3. Forwards the translated payload to ALERT_WEBHOOK_URL
#
# It is a single-file Flask app intended to run as a sidecar container
# next to the monitoring stack. The alternative (running alertmanager
# with the Discord receiver plugin) is heavier and less portable.
#
# Env:
#   ALERT_WEBHOOK_URL   — the destination (Discord or Slack-compatible)
#   LISTEN_HOST         — default 0.0.0.0
#   LISTEN_PORT         — default 9099
#
# Run:
#   pip install flask requests
#   ALERT_WEBHOOK_URL=https://discord.com/api/webhooks/... python alert_webhook.py

import json
import os
import sys
from datetime import datetime, timezone

import requests
from flask import Flask, jsonify, request

app = Flask(__name__)

WEBHOOK_URL = os.environ.get("ALERT_WEBHOOK_URL", "").strip()
LISTEN_HOST = os.environ.get("LISTEN_HOST", "0.0.0.0")
LISTEN_PORT = int(os.environ.get("LISTEN_PORT", "9099"))


def _color_for_status(status: str, severity: str) -> int:
    if status == "firing":
        return 0xE74C3C if severity == "critical" else 0xE67E22
    return 0x2ECC71  # resolved — green


def _build_discord_payload(body: dict) -> dict:
    """Translate a Prometheus webhook body to a Discord webhook payload."""
    alerts = body.get("alerts", [])
    if not alerts:
        return {"content": "_(no alerts in webhook body)_"}

    # Group by status (firing vs resolved) so the message is scannable.
    firing = [a for a in alerts if a.get("status") == "firing"]
    resolved = [a for a in alerts if a.get("status") == "resolved"]

    embeds = []
    for a in firing:
        labels = a.get("labels", {})
        annotations = a.get("annotations", {})
        embeds.append({
            "title": f"🔥 {labels.get('alertname', 'unknown')} (firing)",
            "description": annotations.get("description") or annotations.get("summary", ""),
            "color": _color_for_status("firing", labels.get("severity", "warning")),
            "fields": [
                {"name": "Severity", "value": labels.get("severity", "warning"), "inline": True},
                {"name": "Cluster", "value": labels.get("cluster", "—"), "inline": True},
                {"name": "Service", "value": labels.get("service", "—"), "inline": True},
            ],
            "timestamp": a.get("startsAt", datetime.now(timezone.utc).isoformat()),
        })
    for a in resolved:
        labels = a.get("labels", {})
        annotations = a.get("annotations", {})
        embeds.append({
            "title": f"✅ {labels.get('alertname', 'unknown')} (resolved)",
            "description": annotations.get("description") or annotations.get("summary", ""),
            "color": _color_for_status("resolved", ""),
            "timestamp": a.get("endsAt", datetime.now(timezone.utc).isoformat()),
        })

    return {
        "content": f"{len(firing)} firing, {len(resolved)} resolved",
        "embeds": embeds[:10],  # Discord caps at 10 embeds per message
    }


@app.route("/alert", methods=["POST"])
def alert():
    if not WEBHOOK_URL:
        return jsonify({"error": "ALERT_WEBHOOK_URL is not set"}), 503

    body = request.get_json(force=True, silent=True) or {}
    payload = _build_discord_payload(body)

    try:
        resp = requests.post(WEBHOOK_URL, json=payload, timeout=10)
    except requests.RequestException as e:
        print(f"[alert] webhook POST failed: {e}", file=sys.stderr)
        return jsonify({"error": str(e)}), 502

    if resp.status_code >= 300:
        print(f"[alert] webhook returned {resp.status_code}: {resp.text[:300]}", file=sys.stderr)
        return jsonify({"error": f"webhook returned {resp.status_code}"}), 502

    return jsonify({"ok": True})


@app.route("/healthz")
def healthz():
    return jsonify({"ok": True, "webhook_configured": bool(WEBHOOK_URL)})


if __name__ == "__main__":
    if not WEBHOOK_URL:
        print("WARNING: ALERT_WEBHOOK_URL is not set; /alert will return 503", file=sys.stderr)
    app.run(host=LISTEN_HOST, port=LISTEN_PORT)
