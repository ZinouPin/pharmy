# Pharmy — Operations Monitoring Guide (Phase F9.1 Part 11)

This document describes the production monitoring stack, its metrics flow,
how to use Grafana dashboards, how to troubleshoot alerts, and how to add
a new metric.

---

## Architecture

```
User requests ──► nginx ──► FastAPI backend (port 8000)
                                  │
                        ┌─────────┴──────────┐
                        │                    │
                   /metrics (8000)      structured JSON logs
                        │                    │
                        ▼                    ▼
                  Prometheus (9090)      Loki (future)
                        │
                        ▼
                  Alertmanager (9093)
                        │
                        ▼
                  Webhook (Slack / Discord / PagerDuty)

                  Grafana (3000)
                        │
                  Prometheus datasource ──► dashboards
```

**Key points:**

- The `/metrics` endpoint lives on the **same port** as the API (8000).
  Prometheus scrapes `backend:8000/metrics` every 15s.
- `METRICS_ENABLED=true` (default) exposes the endpoint. Set to `false` to
  disable — the counters continue to increment in process memory (cheap)
  but the scrape endpoint returns 404.
- All metric counters are wrapped in try/except — a metrics outage never
  breaks a business-logic request.
- **No separate metrics HTTP listener** — the FastAPI app stays single-port.
  If you need a separate listener (e.g. for network segregation), extend
  the metrics module to start a second ASGI app on `METRICS_PORT`.

---

## Metric categories

### HTTP request metrics (Part 2)

| Metric | Type | Labels | Description |
|---|---|---|---|
| `http_requests_total` | Counter | `method`, `path_template`, `status` | Total requests per route |
| `http_request_duration_seconds` | Histogram | `method`, `path_template`, `status` | Latency (buckets 5ms–10s) |
| `http_request_errors_total` | Counter | `method`, `path_template` | Unhandled 5xx errors |

**PromQL query for P95 latency:**

```promql
histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m])))
```

### Business metrics (Part 3)

| Metric | Type | Labels | Description |
|---|---|---|---|
| `medication_requests_created_total` | Counter | `status` (active/extended/expired/cancelled) | Requests created / transitioned |
| `pharmacy_responses_total` | Counter | `response_status` (yes/no) | Pharmacist responses |
| `notification_sent_total` | Counter | `provider` (inapp/sms), `status` (success/failed) | Notification deliveries |
| `sse_active_connections` | Gauge | *(none)* | Currently-open SSE connections |
| `uploads_total` | Counter | `type` (prescription/proof_document), `status` (success/failed) | Upload attempts |

### Database metrics (Part 4)

| Metric | Type | Labels | Description |
|---|---|---|---|
| `database_query_duration_seconds` | Histogram | `operation`, `table` | SQLAlchemy query latency |
| `database_query_errors_total` | Counter | `operation`, `table` | SQL query errors |

### Redis metrics (Part 5)

| Metric | Type | Labels | Description |
|---|---|---|---|
| `redis_operations_total` | Counter | `operation` (get/set/delete/ping/…), `status` (hit/miss/success/failure) | Redis calls |

### Rate limit / scheduler (legacy)

| Metric | Type | Labels | Description |
|---|---|---|---|
| `rate_limit_rejections_total` | Counter | `limiter`, `scope` | 429 rejections by limiter type |
| `http_429_total` | Counter | `path_template` | Alias for 429-count panels |
| `scheduler_runs_total` | Counter | `job` | Scheduler executions |
| `scheduler_failures_total` | Counter | `job` | Failed scheduler executions |
| `scheduler_last_run_seconds` | Gauge | `job` | Last-run timestamp |

---

## Prometheus setup

### Scrape interval

15 seconds (configured in `prometheus.yml`). The evaluation interval is
also 15s, so the minimum debounce for an alert is 1 evaluation cycle.

### Retention

15 days (set via `--storage.tsdb.retention.time=15d`). The TSDB lives on
a named Docker volume (`prometheus_data`) so data survives a restart.

### Configuration files

| File | Purpose |
|---|---|
| `infra/monitoring/prometheus/prometheus.yml` | Scrape jobs, alertmanager address, rule file reference |
| `infra/monitoring/prometheus/alerts.yml` | Alert rules (5 alerts, see below) |

### Reloading config

Apply changes without restarting the container:

```bash
docker compose exec prometheus kill -s HUP 1
```

Or use Prometheus's HTTP reload endpoint:

```bash
curl -XPOST http://prometheus:9090/-/reload
```

---

## Alerts

| Alert name | Condition | Severity | Expected action |
|---|---|---|---|
| `PharmyHighAPILatency` | P95 > 1s for 5min | **warning** | Check DB / Redis / S3 latency. Look at `database_query_duration_seconds` |
| `PharmyHighAPIErrors` | 5xx rate > 5% for 5min | **critical** | Check Sentry for recent errors. Check deploy log — may need rollback |
| `PharmyDatabaseUnavailable` | DB errors && zero successful queries for 2min | **critical** | `pg_isready -h postgres`. Check Postgres logs and compose health |
| `PharmyRedisUnavailable` | 50%+ failure rate for 2min | **warning** | Redis fails open — no request failure, but latency increases. Check Redis health |
| `PharmyContainerRestartLoop` | > 3 restarts in 10min | **critical** | Crash loop. Check recent logs, deployment tag, rollback if needed |

### Inhibit rules

When the database is down, the "HighAPIErrors" and "RedisUnavailable"
alerts are suppressed — the on-call should focus on the database.

---

## Grafana usage

### Access

Grafana runs on the internal docker network only. Access it via one of:

```bash
# SSH tunnel
ssh -L 3000:grafana:3000 deploy@${PRODUCTION_HOST}
# Then open http://localhost:3000

# Or via the frontend's private nginx location (if configured)
```

### Default credentials

- Username: `admin`
- Password: `admin` (override via `GF_ADMIN_PASSWORD` env var)

### Dashboard: "Pharmy Production Overview"

**Sections:**

| Section | Panels | What to look for |
|---|---|---|
| **API** | RPS, Error rate, avg/P95/P99 latency | Latency spikes above 1s, error rate > 5% |
| **Database** | Query latency, DB failures | Non-zero failures, P95 > 500ms |
| **Redis** | Cache hit ratio, operations, failure rate | Hit ratio < 70% indicates cold cache or missing logic |
| **Notifications** | Active SSE connections, notification success rate | Dropping SSE count may indicate a proxy issue |
| **Business** | Requests created, pharmacy responses, matches | Flat-lining metrics may indicate a frontend bug |
| **Infrastructure** | CPU, memory, restarts | Restarts > 3 in 10min = crash loop |

### Refreshing

The dashboard auto-refreshes every 30s. The Prometheus query step is 15s.

---

## Adding a new metric

1. **Define in** `backend/app/core/metrics.py`:
   ```python
   widgets_sold_total = Counter(
       "widgets_sold_total",
       "Total widgets sold.",
       ["widget_type", "region"],
       registry=REGISTRY,
   )
   ```

2. **Increment** at the relevant call site. Wrap in try/except:
   ```python
   try:
       from app.core.metrics import widgets_sold_total
       widgets_sold_total.labels(widget_type="foo", region="bar").inc()
   except Exception:
       pass
   ```

3. **Add a dashboard panel** in `infra/monitoring/grafana/dashboards/pharmy-production.json`:
   - Copy an existing `timeseries` or `stat` panel.
   - Set the `expr` to `rate(widgets_sold_total[5m])`.
   - Re-run `docker compose up -d grafana` to reload.

4. **Add an alert** in `infra/monitoring/prometheus/alerts.yml`:
   - Add a new rule object to the `pharmy.api` group.
   - Reload Prometheus: `docker compose exec prometheus kill -s HUP 1`.

5. **Document** in this file under the relevant metric category.

---

## Troubleshooting

### `/metrics` returns 404

Check that `METRICS_ENABLED` is `true`. The default is `true` — if you
explicitly set `METRICS_ENABLED=false`, the endpoint is not mounted.

### Scrape targets are down in Prometheus

```bash
docker compose exec prometheus wget -qO- http://backend:8000/metrics
```

If that works, check the `prometheus.yml` target list. If not, check
the backend container and its health.

### Grafana shows "No data"

1. Check Prometheus at `http://prometheus:9090/graph` — run the same
   PromQL query manually.
2. If Prometheus shows data, check the datasource URL in Grafana
   (`infra/monitoring/grafana/provisioning/datasources/datasource.yml`).
3. Restart Grafana: `docker compose restart grafana`.

### Alerts not firing

```bash
docker compose exec prometheus promtool test rules /etc/prometheus/alerts.yml
```

Check the alert state in the Prometheus UI at `/alerts`. Ensure the
`alerting.alertmanagers` block in `prometheus.yml` points at `alertmanager:9093`.

### Alertmanager not sending webhooks

```bash
docker compose logs alertmanager
```

Check `ALERT_WEBHOOK_URL` environment variable. The Alertmanager config
references ``${ALERT_WEBHOOK_URL}`` which is interpolated at startup.

---

## Production deployment

1. Ensure `METRICS_ENABLED=true` in `.env.production`.
2. Run `docker compose up -d prometheus alertmanager grafana`.
3. Verify Prometheus targets are up at `http://prometheus:9090/targets`.
4. Verify Grafana at `http://grafana:3000` (via SSH tunnel).
5. Load the "Pharmy Production Overview" dashboard — panes should populate
   within 15 seconds.
6. Run the smoke tests: `./infra/scripts/smoke.sh`.
7. Verify business metrics: create a request, respond as pharmacist, confirm
   the counters increment in Grafana.
