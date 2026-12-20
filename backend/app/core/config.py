import os
import re
from urllib.parse import urlparse

from dotenv import load_dotenv
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class SettingsError(RuntimeError):
    """Raised at startup when a configuration value is unsafe for production."""


# Secrets/placeholders that must never reach a running server.
_INSECURE_JWT_SECRETS = {"", "change_me", "changeme", "secret", "your-secret-key"}


class Settings(BaseSettings):
    DATABASE_URL: str
    JWT_SECRET_KEY: str
    JWT_ALGORITHM: str
    ACCESS_TOKEN_EXPIRE_MINUTES: int
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30
    REFRESH_COOKIE_NAME: str = "pharmy_refresh"
    REFRESH_COOKIE_SECURE: bool = True
    REFRESH_COOKIE_SAMESITE: str = "lax"
    REFRESH_COOKIE_PATH: str = "/"
    # Refresh-token pepper: a dedicated HMAC key for SHA-256 hashing of refresh
    # tokens before storage. MUST be >= 32 chars in production. When left empty
    # (dev/test only), hash_refresh_token falls back to JWT_SECRET_KEY.
    # Rotating JWT_SECRET_KEY is safe. Rotating REFRESH_TOKEN_PEPPER is the
    # documented way to force-logout every user (it invalidates every stored
    # refresh-session hash).
    REFRESH_TOKEN_PEPPER: str = ""
    UPLOAD_DIR: str
    FRONTEND_URL: str
    # Maintenance endpoints are disabled by default (empty secret => 403).
    # Set MAINTENANCE_SECRET in dev/staging to allow manual triggers.
    MAINTENANCE_SECRET: str = ""

    # --- Brute-force protection (Objective 2) ---
    # Per-IP failed-login limit within LOGIN_WINDOW_SECONDS.
    LOGIN_MAX_IP_FAILURES: int = 10
    # Per-email failed-login limit within LOGIN_WINDOW_SECONDS.
    LOGIN_MAX_EMAIL_FAILURES: int = 5
    # Sliding window length (seconds) for the above limits.
    LOGIN_WINDOW_SECONDS: int = 300
    # How long an account stays locked after the email limit is hit (seconds).
    LOGIN_LOCKOUT_SECONDS: int = 600

    # --- Upload abuse protection (Objective 4) ---
    # Maximum simultaneously-active requests one patient may have open.
    MAX_ACTIVE_REQUESTS_PER_PATIENT: int = 5
    # Maximum request-creation uploads one patient may make per window.
    UPLOAD_RATE_LIMIT: int = 20
    UPLOAD_RATE_WINDOW_SECONDS: int = 3600
    # Abort uploads if free disk on the upload volume drops below this (bytes).
    MIN_FREE_DISK_BYTES: int = 512 * 1024 * 1024  # 512 MB

    # --- Upload rate limiting (F7.1 Part 3) ---
    # Per-(hashed-IP) and per-identifier sliding-window limits for the
    # pharmacist-registration document upload (anonymous endpoint). Independent
    # counters so one shared IP doesn't lock out a genuine new registration.
    PHARMACIST_REG_UPLOAD_RATE_LIMIT: int = 5
    PHARMACIST_REG_UPLOAD_WINDOW_SECONDS: int = 3600
    # Purge upload_attempts rows older than this (seconds). 0 disables.
    UPLOAD_ATTEMPT_RETENTION_SECONDS: int = 24 * 3600  # 24 hours

    # --- Registration rate limiting (audit P0-2) ---
    # Per-(hashed-IP) and per-identifier sliding-window limit for the patient
    # registration endpoint. Prevents automated account creation DoS. Mirrors
    # the pharmacist-registration upload limiter pattern.
    REGISTRATION_RATE_LIMIT: int = 5
    REGISTRATION_RATE_WINDOW_SECONDS: int = 3600

    # --- Scheduler (Objective 7) ---
    # Run the request-expiration job every N seconds. Set to 0 to disable.
    SCHEDULER_EXPIRE_INTERVAL_SECONDS: int = 300

    # --- SSE revalidation (F7.1) ---
    # While a notification stream is open, re-check the user's auth status
    # (token_version, suspended, etc.) at most every N seconds so a suspend /
    # logout-all takes effect on an already-open connection. Must be > 0.
    SSE_REVALIDATE_INTERVAL_SECONDS: int = 45
    # Maximum concurrent SSE streams one user may hold open (across tabs /
    # devices). A user (or a stolen token) opening unbounded tabs would
    # otherwise create one subscriber + one asyncio.Queue per tab, exhausting
    # memory and file descriptors. Over the cap the new connection gets 429.
    # 0 disables the cap (not recommended).
    MAX_SSE_CONNECTIONS_PER_USER: int = 5

    # --- Refresh-token rate limiting (H3) ---
    # Maximum refresh-token rotations per IP within the window.
    REFRESH_RATE_LIMIT: int = 30
    REFRESH_RATE_WINDOW_SECONDS: int = 60

    # --- Trusted hosts (ENG-003) ---
    # Comma-separated allowed Host header values:
    #   - In production this MUST be set (startup fails otherwise).
    #   - In development, when empty, defaults to localhost/127.0.0.1/::1.
    #   - Set to "*" to bypass host validation (use only in dev/test).
    TRUSTED_HOSTS: str = ""

    # --- Database resilience (Phase 12 O3) ---
    # pool_pre_ping is always on (see session._build_engine). These tune the
    # pool sizing/recycle. pool_recycle in seconds (1800 = 30 min).
    DATABASE_POOL_SIZE: int = 5
    DATABASE_MAX_OVERFLOW: int = 10
    DATABASE_POOL_RECYCLE_SECONDS: int = 1800

    # --- Data lifecycle (Phase 12 O11) ---
    # Purge login_attempts older than this (seconds). 0 disables.
    LOGIN_ATTEMPT_RETENTION_SECONDS: int = 30 * 24 * 3600  # 30 days
    # Purge read notifications older than this (seconds). 0 disables.
    NOTIFICATION_RETENTION_SECONDS: int = 90 * 24 * 3600  # 90 days

    # --- Web Push (background notifications) ---
    # VAPID keys for the Web Push protocol (RFC 8292 + RFC 8291 aes128gcm).
    # Both keys are base64url-encoded (no padding):
    #   VAPID_PUBLIC_KEY  — 65-byte uncompressed P-256 point (sent to browsers
    #     as `applicationServerKey` and via GET /push/vapid-key).
    #   VAPID_PRIVATE_KEY — 32-byte P-256 scalar (server-side ONLY, signs the
    #     per-request VAPID JWT; never exposed to any client).
    # Empty = Web Push disabled (push fan-out becomes a no-op; subscriptions
    # endpoints return 503). Generate with:
    #   python scripts/generate_vapid_keys.py
    VAPID_PUBLIC_KEY: str = ""
    VAPID_PRIVATE_KEY: str = ""
    # Contact URL included in the VAPID JWT `sub` claim (RFC 8292 requires a
    # URL or mailto: so a push service can contact the operator).
    VAPID_SUBJECT: str = "mailto:admin@example.com"

    # --- Native push (Android FCM; Windows WNS stubbed) ---
    # Path to a Firebase service-account JSON file (server-side ONLY, e.g.
    # mounted secret or host path). Empty = native push disabled entirely
    # (device registration still works; fan-out becomes a no-op). The
    # project_id is read from the JSON itself — no separate env var.
    # The file must never be committed and never exposed to clients.
    FCM_CREDENTIALS_FILE: str = ""
    # Windows Push Notification Services credentials for the future WNS
    # sender. Empty = windows pushes are skipped (see
    # app/core/native_push.py::send_wns). Server-side ONLY.
    WNS_PACKAGE_SID: str = ""
    WNS_CLIENT_SECRET: str = ""
    # Run the data-retention cleanup job every N seconds. 0 disables.
    SCHEDULER_CLEANUP_INTERVAL_SECONDS: int = 86400  # daily
    # --- Prescription image retention (Phase F9.2) ---
    # Auto-delete on-disk prescription photos older than this (seconds). The DB
    # row is NEVER touched; only the file bytes are removed. The
    # ``/requests/{id}/image`` route returns 410 Gone once the file is gone.
    # Default 24h10m (matches the request TTL + 10-minute grace window).
    # 0 disables the sweep entirely.
    PRESCRIPTION_IMAGE_RETENTION_SECONDS: int = 24 * 3600 + 10 * 60

    # --- Deployment environment (ENG-003) ---
    # "development" (default) auto-allows localhost/127.0.0.1/::1 when
    # TRUSTED_HOSTS is empty.  "production" requires TRUSTED_HOSTS to be set.
    ENVIRONMENT: str = "development"

    # --- Proxy header trust (ENG-004) ---
    # When True, the app trusts that uvicorn's --proxy-headers +
    # --forwarded-allow-ips have already validated X-Forwarded-For and
    # replaced request.client.host with the real client IP.
    # Set True in production (behind nginx); keep False in development.
    TRUST_PROXY_HEADERS: bool = False

    # --- Error monitoring (ENG-004) ---
    # Sentry DSN. Empty = Sentry disabled, app behaves exactly as before.
    SENTRY_DSN: str = ""
    SENTRY_ENVIRONMENT: str = "development"
    SENTRY_TRACES_SAMPLE_RATE: float = 0.05

    # --- Redis cache (ENG-013) ---
    # Redis connection string. Empty = cache disabled, app works without Redis.
    REDIS_URL: str = ""
    # Master switch; when False no cache operations are attempted.
    CACHE_ENABLED: bool = True
    # Default TTL for cached items in seconds (5 minutes).
    CACHE_DEFAULT_TTL: int = 300

    # --- Thread pool (ENG-012) ---
    # Number of worker threads for synchronous FastAPI endpoints. FastAPI runs
    # sync ``def`` handlers via AnyIO's thread pool.  Increase this when the
    # application handles blocking I/O (DB queries, file uploads) under
    # concurrent load.  Recommended values:
    #   Small deployment:   20
    #   Medium deployment:  50
    #   Large deployment:  100
    # Must be between 4 and 500.
    THREADPOOL_SIZE: int = 50

    # --- Logging (Phase 12 O5) ---
    # "json" emits structured JSON logs; "text" emits human-readable lines.
    LOG_FORMAT: str = "json"
    LOG_LEVEL: str = "INFO"

    # --- Manual review moderation ---
    # How long a pending-manual-review request lives before auto-expiry (hours).
    MANUAL_REVIEW_TTL_HOURS: int = 24
    # How long an admin's review lock lasts without a heartbeat (minutes).
    MANUAL_REVIEW_LOCK_TTL_MINUTES: int = 15
    # How often the scheduler sweeps for expired manual reviews (seconds). 0 disables.
    SCHEDULER_MANUAL_REVIEW_EXPIRE_INTERVAL_SECONDS: int = 300

    # --- Open Services pharmacy presence ---
    # A pharmacy counts as "application connected" while its
    # ``pharmacist_profiles.last_seen_at`` is within this many seconds of
    # now. The pharmacist app beats every 30s (foreground) / ~60s
    # (throttled background tab); 180s tolerates throttling while still
    # closing stale rows minutes after a real disconnect. Evaluated
    # lazily at read time — no sweep job.
    PRESENCE_THRESHOLD_SECONDS: int = 180

    # --- Prometheus metrics (Phase F9.1 Part 1) ---
    # Master switch for the /metrics endpoint.  When False the endpoint is
    # not mounted and any request to /metrics returns 404.  The metric
    # objects still exist in process memory (increments are cheap) but
    # no scrape work is done.
    METRICS_ENABLED: bool = True
    # Port number that the monitoring stack uses when scraping the backend.
    # The metrics endpoint is mounted on the SAME port as the application
    # (no separate listener); this setting is purely for documentation and
    # for the Prometheus job definition in prometheus.yml.
    METRICS_PORT: int = 9090

    # --- IP-hash salt for rate-limit IP anonymisation ---
    # A dedicated HMAC salt for SHA-256 hashing of client IPs before storage.
    # Using a value that is SEPARATE from JWT_SECRET_KEY means rotating the
    # JWT secret does NOT invalidate stored rate-limit IP hashes.  Defaults
    # to JWT_SECRET_KEY for backward compatibility in existing deployments,
    # but production configs SHOULD set a distinct value.
    IP_HASH_SALT: str = ""

    # --- Refresh session retention ---
    # Purge refresh_sessions rows whose expires_at is older than this (seconds).
    # Default 31 days (1 day beyond the max token lifetime of 30). 0 disables.
    REFRESH_SESSION_RETENTION_SECONDS: int = 31 * 24 * 3600  # 31 days

    # --- Upload body size limit ---
    # Maximum upload body size in bytes. Applies to both prescription images
    # and pharmacist proof documents. Values larger than nginx's
    # client_max_body_size (12m) are truncated before reaching the app.
    # This is the application-level enforcement — always hit BEFORE the file
    # is read into memory.
    MAX_UPLOAD_SIZE: int = 10 * 1024 * 1024  # 10 MB

    # --- Medication-image AI validation (see AGENTS.md) ---
    # Provider selector for the medication-only AI validation step. Empty
    # (the default) disables validation: medication create requests are
    # accepted without an AI check. Set to "ollama" in production to
    # require the check. Switching providers requires NO code change —
    # only this env var + AI_API_KEY + (optionally) AI_MODEL.
    # Supported providers: "ollama", "gemini", "openrouter", "nvidia".
    AI_PROVIDER: str = ""
    # API key for the configured provider. Must be set when AI_PROVIDER is
    # non-empty; the startup validator will refuse to boot otherwise.
    AI_API_KEY: str = ""
    # Model id forwarded to the provider. Empty falls back to:
    #   ollama     -> "gemma4:31b"
    #   gemini     -> "gemini-flash-latest"
    #   openrouter -> "google/gemini-2.0-flash-001"
    #   nvidia     -> "minimaxai/minimax-m3"
    AI_MODEL: str = ""
    # Total request timeout (seconds) for one AI call. Gemini 3.x Flash is a
    # thinking model — it emits a "thought" step before the final model_output
    # step, which adds ~5–30s of latency even on a healthy key. Under Google
    # load it can approach the upper bound of this window. 90s gives the
    # thinking pass comfortable headroom while still surfacing a real
    # timeout before the patient gives up.
    AI_TIMEOUT_SECONDS: int = 90
    # Maximum number of concurrent AI validation calls. Each call blocks a
    # thread pool worker for AI_TIMEOUT_SECONDS. A bounded semaphore prevents
    # the entire thread pool from being exhausted under concurrent medication
    # uploads, leaving workers available for other requests (login, list, etc.).
    # Set to 0 to disable the concurrency cap (not recommended in production).
    AI_CONCURRENCY_LIMIT: int = 5

    # --- Medication prompt categories ---
    # Comma-separated list of product categories the AI should accept as
    # valid pharmacy-stock items when validating a medication-type request.
    # Empty string preserves the legacy behaviour (only strict medications
    # accepted). Default includes medications + the six categories requested
    # by the operator: medical equipment, cosmetics, and four baby-product
    # types.
    MEDICATION_PROMPT_CATEGORIES: str = (
        "medication, medical equipment, cosmetics, "
        "baby milk, baby cereal, baby diapers, baby articles"
    )

    # --- Compliance AI detection (see AI_Compliance_Review_Implementation_Spec.md) ---
    # Provider selector for the prescription compliance check. Empty (the
    # default) disables the feature: prescription uploads go straight to the
    # pharmacist feed unchanged. Set to "ollama" in production to require the
    # check. Separate from AI_PROVIDER (medication validation) so the two
    # features can use different models / providers independently.
    # Supported providers: "ollama", "gemini", "openrouter", "nvidia".
    COMPLIANCE_AI_PROVIDER: str = ""
    # API key for the configured compliance provider.
    COMPLIANCE_AI_API_KEY: str = ""
    # Model id forwarded to the provider. Default per provider:
    #   ollama     -> "gemma4:31b"
    #   gemini     -> "gemini-flash-latest"
    #   openrouter -> "google/gemini-2.0-flash-001"
    #   nvidia     -> "minimaxai/minimax-m3"
    COMPLIANCE_AI_MODEL: str = ""
    # Total request timeout (seconds) for one compliance AI call.
    COMPLIANCE_AI_TIMEOUT_SECONDS: int = 90
    # Configurable compliance engine — the backend evaluates the AI's indicator
    # report against these thresholds. Changing regulations requires only a
    # config change (no code change).
    COMPLIANCE_MIN_INDICATORS: int = 3
    COMPLIANCE_MIN_CONFIDENCE: float = 0.80
    # Comma-separated indicator keys the AI is asked to detect.
    COMPLIANCE_INDICATORS: str = "yellow_prescription,address,n_serie,n_ordre,sex,patient_name"
    # Comma-separated indicator keys that, when confirmed (detected AND
    # confidence >= COMPLIANCE_MIN_CONFIDENCE), force a compliance review
    # REGARDLESS of the COMPLIANCE_MIN_INDICATORS count. OR-combined with
    # the count threshold. A key listed here but absent from
    # COMPLIANCE_INDICATORS simply never triggers (the report normalises
    # missing keys to detected=False — fail-closed direction).
    COMPLIANCE_MANDATORY_INDICATORS: str = "patient_name"
    # How long a compliance_review_pending request lives before auto-expiry.
    COMPLIANCE_REVIEW_TTL_HOURS: int = 24
    # How often the scheduler sweeps for expired compliance reviews (seconds).
    SCHEDULER_COMPLIANCE_REVIEW_EXPIRE_INTERVAL_SECONDS: int = 300

    model_config = SettingsConfigDict(extra="ignore")

    @field_validator("THREADPOOL_SIZE")
    @classmethod
    def _validate_threadpool(cls, v: int) -> int:
        """Reject out-of-range thread pool sizes at config load time."""
        if v < 4:
            raise ValueError(
                f"THREADPOOL_SIZE={v} is too low. Minimum allowed value is 4."
            )
        if v > 500:
            raise ValueError(
                f"THREADPOOL_SIZE={v} is too high. Maximum allowed value is 500."
            )
        return v


# Export the .env file into os.environ (override=False keeps real env vars
# winning). os.environ is the SINGLE configuration channel: Settings reads
# it via pydantic-settings (no env_file= in model_config). The .env-only
# path (pydantic's built-in dotenv loading) is deliberately NOT used because
# it fills the Settings object but never os.environ, and
# ai_key_pool.build_key_pool() reads numbered API keys (AI_API_KEY_1..N /
# COMPLIANCE_AI_API_KEY_1..N) via os.getenv — with only the .env path active,
# the numbered keys silently collapse to the single-key fallback. In the
# container there is no .env file -> no-op. Skipped under ENVIRONMENT=test so
# dev .env secrets never leak into the test process (conftest sets
# ENVIRONMENT=test before any app import).
if os.environ.get("ENVIRONMENT", "").strip().lower() != "test":
    load_dotenv(override=False)

settings = Settings()

# Minimum cryptographic strength for the JWT signing key, measured as the raw
# character length. 32 random URL-safe characters comfortably exceed 128 bits
# of entropy; we require >= 32 chars as a conservative strength floor.
_JWT_MIN_SECRET_LENGTH = 32


def validate_jwt_secret(secret: str) -> None:
    """Raise SettingsError unless `secret` is safe to sign tokens with.

    Blocks the well-known placeholder values, empty strings, and any key
    shorter than 32 characters. Called at application startup so an insecure
    configuration can never serve a single request.
    """
    if secret is None:
        raise SettingsError("JWT_SECRET_KEY is not set.")
    if secret in _INSECURE_JWT_SECRETS:
        raise SettingsError(
            "JWT_SECRET_KEY is set to a known insecure placeholder "
            f"({secret!r}). Generate a strong random secret, e.g. "
            "`python -c \"import secrets; print(secrets.token_urlsafe(48))\"`."
        )
    if len(secret) < _JWT_MIN_SECRET_LENGTH:
        raise SettingsError(
            "JWT_SECRET_KEY must be at least "
            f"{_JWT_MIN_SECRET_LENGTH} characters (got {len(secret)}). "
            "Use a strong random secret of >= 48 chars."
        )


def validate_threadpool_size(value: int) -> int:
    """Validate THREADPOOL_SIZE is in the acceptable range [4, 500].

    Returns the value unchanged on success. Raises SettingsError on failure.
    """
    if value < 4:
        raise SettingsError(
            f"THREADPOOL_SIZE={value} is too low. "
            "Minimum allowed value is 4."
        )
    if value > 500:
        raise SettingsError(
            f"THREADPOOL_SIZE={value} is too high. "
            "Maximum allowed value is 500."
        )
    return value


def validate_trusted_hosts() -> list[str]:
    """Validate TRUSTED_HOSTS based on ENVIRONMENT. Returns the allowed hosts list.

    Production:
        Fails startup if TRUSTED_HOSTS is empty or unset.
    Development:
        Defaults to ``["localhost", "127.0.0.1", "::1"]`` when empty.
    Any environment:
        ``"*"`` in the list bypasses host validation (dev/test only).
    """
    hosts = [h.strip() for h in settings.TRUSTED_HOSTS.split(",") if h.strip()]

    if "*" in hosts:
        return ["*"]

    env = settings.ENVIRONMENT.strip().lower()
    if env == "production":
        if not hosts:
            raise SettingsError(
                "TRUSTED_HOSTS is required in production. "
                "Set it to a comma-separated list of allowed Host header "
                "values, e.g. 'api.example.com,www.example.com'."
            )
        return hosts

    # Development / test: use safe defaults when nothing explicitly set.
    if not hosts:
        return ["localhost", "127.0.0.1", "::1"]
    return hosts


def _validate_single_origin(raw: str) -> str:
    """Validate and normalise a single CORS origin string.

    Accepts only true web origins of the form ``scheme://host[:port]`` with
    NO path, query, fragment, or params. Returns the origin with a single
    trailing slash (e.g. ``https://example.com/``) so callers compare against
    a canonical form.
    """
    text = raw.strip()
    if not text:
        raise SettingsError("Empty origin in FRONTEND_URL.")
    parsed = urlparse(text)
    if parsed.scheme not in ("http", "https"):
        raise SettingsError(
            f"Invalid CORS origin {raw!r}: scheme must be 'http' or 'https'."
        )
    if not parsed.hostname:
        raise SettingsError(
            f"Invalid CORS origin {raw!r}: missing hostname."
        )
    # Reject any netloc that isn't a clean host[:port] (e.g. ``example.com;p``
    # parses with the ``;p`` folded into netloc). A CORS origin is only ever
    # host + optional port, so guard the netloc charset directly.
    if not re.match(r"^[A-Za-z0-9._:\-]+$", parsed.netloc):
        raise SettingsError(
            f"Invalid CORS origin {raw!r}: the host contains illegal characters."
        )
    # Reject anything beyond scheme://host[:port]. A bare origin carries no
    # path/query/fragment; allowing them would let a misconfigured origin
    # silently scope credentials to a sub-path or leak via a crafted URL.
    if parsed.path not in ("", "/"):
        raise SettingsError(
            f"Invalid CORS origin {raw!r}: must not contain a path "
            f"(got {parsed.path!r})."
        )
    if parsed.query:
        raise SettingsError(
            f"Invalid CORS origin {raw!r}: must not contain a query string."
        )
    if parsed.fragment:
        raise SettingsError(
            f"Invalid CORS origin {raw!r}: must not contain a fragment."
        )
    if parsed.params:
        raise SettingsError(
            f"Invalid CORS origin {raw!r}: must not contain URL params."
        )
    # Normalise to scheme://netloc/ (netloc already includes port if given).
    return f"{parsed.scheme}://{parsed.netloc}/"


def validate_cors_origins() -> list[str]:
    """Validate FRONTEND_URL as one or more CORS origins.

    FRONTEND_URL is a comma-separated list of allowed origins, each of the
    form ``http(s)://host[:port]``. Empty, malformed, scheme-less, or
    path/query/fragment-bearing values fail startup with a clear message
    (they are misconfigurations that either break CORS or weaken security
    when ``allow_credentials=True``).

    Returns the deduped, normalised list of origins.
    """
    raw = settings.FRONTEND_URL or ""
    entries = [e for e in (s.strip() for s in raw.split(",")) if e]
    if not entries:
        raise SettingsError(
            "FRONTEND_URL is required. Set it to a comma-separated list of "
            "allowed origins, e.g. 'https://app.example.com'."
        )
    normalised: list[str] = []
    seen: set[str] = set()
    for entry in entries:
        origin = _validate_single_origin(entry)
        if origin not in seen:
            seen.add(origin)
            normalised.append(origin)
    return normalised


def validate_security_config() -> None:
    """Fail fast at startup if any security-critical setting is missing or unsafe.

    Centralises the boot-time checks so an insecure configuration can never
    serve a single request. Called from the application lifespan BEFORE any
    other initialisation. Each failure raises :class:`SettingsError` with a
    message that points at the offending setting.
    """
    # JWT signing key: present + strong (delegates to the existing validator).
    validate_jwt_secret(settings.JWT_SECRET_KEY)

    # Database URL: must be present (pydantic-settings already enforces the
    # type, but an empty string could slip through an env override).
    if not settings.DATABASE_URL:
        raise SettingsError("DATABASE_URL is not set.")

    # FRONTEND_URL: must parse as valid CORS origins.
    validate_cors_origins()

    # Token lifetime: a non-positive expiry would mint already-expired tokens.
    if settings.ACCESS_TOKEN_EXPIRE_MINUTES <= 0:
        raise SettingsError(
            f"ACCESS_TOKEN_EXPIRE_MINUTES must be > 0 "
            f"(got {settings.ACCESS_TOKEN_EXPIRE_MINUTES})."
        )
    if settings.REFRESH_TOKEN_EXPIRE_DAYS <= 0:
        raise SettingsError(
            f"REFRESH_TOKEN_EXPIRE_DAYS must be > 0 "
            f"(got {settings.REFRESH_TOKEN_EXPIRE_DAYS})."
        )

    # Refresh-token pepper: required in production; must be strong.
    pepper = settings.REFRESH_TOKEN_PEPPER
    if pepper:
        if pepper in _INSECURE_JWT_SECRETS:
            raise SettingsError(
                "REFRESH_TOKEN_PEPPER is set to a known insecure placeholder "
                f"({pepper!r}). Generate a strong random secret, e.g. "
                "`python -c \"import secrets; print(secrets.token_urlsafe(48))\"`."
            )
        if len(pepper) < _JWT_MIN_SECRET_LENGTH:
            raise SettingsError(
                "REFRESH_TOKEN_PEPPER must be at least "
                f"{_JWT_MIN_SECRET_LENGTH} characters (got {len(pepper)}). "
                "Use a strong random secret of >= 48 chars."
            )
    elif settings.ENVIRONMENT == "production":
        raise SettingsError(
            "REFRESH_TOKEN_PEPPER is required in production. "
            "Set it to a strong random secret (>= 48 chars), "
            "e.g. `python -c \"import secrets; print(secrets.token_urlsafe(48))\"`."
        )

    # Upload directory: must exist or be creatable so the first upload does
    # not crash with an opaque OSError. Best-effort: a permission failure on a
    # parent we cannot create surfaces here instead of mid-request.
    try:
        from pathlib import Path

        Path(settings.UPLOAD_DIR).mkdir(parents=True, exist_ok=True)
    except OSError as exc:
        raise SettingsError(
            f"UPLOAD_DIR {settings.UPLOAD_DIR!r} does not exist and could not "
            f"be created: {exc}."
        ) from exc
