# Pharmy — Alertmanager configuration template (Phase F9.1 Part 9).
#
# P0-3 fix: this file is the envsubst template. At container start the
# alertmanager entrypoint renders it to alertmanager.yml, substituting
# ${ALERT_WEBHOOK_URL} from the environment. The previous setup committed
# alertmanager.yml with the literal `${ALERT_WEBHOOK_URL}` and ran
# alertmanager with no `--config.expand-env` flag, so the webhook delivery
# host was literally `${ALERT_WEBHOOK_URL}` and never resolved — zero
# alerts reached operators.
#
# Routes alerts to a single webhook by default.  The webhook URL is
# supplied at deploy time via the ALERT_WEBHOOK_URL env var (see
# docker-compose.production.yml).  Slack / Discord / PagerDuty
# all accept the JSON payload shape emitted here.
#
# Grouping: by alert name + service so a multi-route outage produces
# ONE notification, not N.  `group_wait: 30s` debounces a flapping
# metric.
#
# To add a new channel (e.g. PagerDuty for critical-only):
#   1. Add a new `receiver:` block with the routing tree.
#   2. Use the `routes:` block to filter by `severity=critical`.
#   3. Reload Alertmanager: `curl -XPOST alertmanager:9093/-/reload`.

global:
  resolve_timeout: 5m

route:
  receiver: "pharmy-webhook"
  group_by: ["alertname", "service"]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 4h
  routes:
    # Critical alerts also go to the on-call channel (PagerDuty
    # / Opsgenie / phone bridge — configured per-environment).
    - match_re:
        severity: "critical"
      receiver: "pharmy-webhook"
      continue: true

receivers:
  - name: "pharmy-webhook"
    webhook_configs:
      - url: "${ALERT_WEBHOOK_URL}"
        send_resolved: true
        max_alerts: 0  # no cap

# Inhibit rules: a "DB down" alert is a known precursor to "API
# errors" and "Redis errors" — silence the noise so the on-call
# focuses on the root cause.
inhibit_rules:
  - source_match:
      alertname: "PharmyDatabaseUnavailable"
    target_match_re:
      alertname: "Pharmy(HighAPIErrors|HighAPILatency|RedisUnavailable)"
    equal: ["service"]
