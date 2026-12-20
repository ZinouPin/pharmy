import logging
import re
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.netutil import hash_client_ip
from app.core.security import (
    create_access_token,
    hash_password,
    verify_password,
)
from app.models.login_attempt import LoginAttempt
from app.models.user import User
from app.repositories.audit_log_repository import AuditLogRepository
from app.repositories.login_attempt_repository import LoginAttemptRepository
from app.repositories.user_repository import UserRepository
from app.schemas.user import UserRegister
from app.services.cache_service import cache

logger = logging.getLogger(__name__)


# Mirrored from app.schemas.user to keep the service layer self-contained
# (services can be called outside the HTTP path in tests / CLIs).
_PHONE_REGEX = re.compile(r"^0\d{9}$")


def _to_aware_utc(dt: datetime) -> datetime:
    """Normalize a datetime to timezone-aware UTC.

    Some dialects (notably SQLite) silently strip tzinfo from
    DateTime(timezone=True) columns on round-trip, so a value written as
    aware-UTC is read back naive. Comparing it to an aware `now()` raises
    TypeError. This helper makes every lockout/timestamp comparison safe
    regardless of the storage backend.
    """
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _validate_phone(phone: str) -> str:
    """Defence-in-depth phone format check at the service boundary.

    The schema layer already enforces this on HTTP requests, but services may
    be called from non-HTTP entry points (CLI scripts, background jobs). The
    regex is the same one the schema uses.
    """
    if not _PHONE_REGEX.match(phone or ""):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A valid phone number is required.",
        )
    return phone


class AuthService:
    """Orchestrates registration, authentication, token issuance, and the
    login brute-force limiter (Objective 2).
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = UserRepository(db)
        self.attempts = LoginAttemptRepository(db)
        self.audit = AuditLogRepository(db)

    # ------------------------------------------------------------------
    # Registration
    # ------------------------------------------------------------------

    def register_user(self, payload: UserRegister) -> User:
        # Defensive phone check (the schema already validated, but services
        # can be called outside the HTTP layer).
        phone = _validate_phone(payload.phone)

        # Verify phone uniqueness
        existing = self.repo.get_by_phone(phone)
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Phone already registered",
            )
        # Hash password and create user.
        # Patients are active immediately; pharmacists require admin approval.
        initial_status = "active" if payload.role == "patient" else "pending"
        user = User(
            name=payload.name,
            phone=phone,
            password_hash=hash_password(payload.password),
            role=payload.role,
            status=initial_status,
        )
        created = self.repo.create(user)
        # Repo is transaction-neutral (flush only); the service owns the commit.
        # Two concurrent registrations with the same phone can both pass the
        # SELECT uniqueness check above and collide on the UNIQUE index at
        # commit time. Catch the IntegrityError and surface a clean 409 instead
        # of leaking a 500 to the client.
        try:
            self.db.commit()
        except IntegrityError:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Phone already registered",
            )
        return created

    # ------------------------------------------------------------------
    # Authentication + brute-force protection (Objective 2)
    # ------------------------------------------------------------------

    def _now(self) -> datetime:
        return datetime.now(timezone.utc)

    def _check_lockout(self, user: User | None, phone: str) -> None:
        """Reject with 423 if the account is currently locked.

        A None user (unknown phone) is never "locked" at the user level — the
        per-identifier/per-IP failure counters still throttle the attacker.
        """
        if user is None:
            return
        lu = user.locked_until
        if lu is not None and _to_aware_utc(lu) > self._now():
            wait = int((_to_aware_utc(lu) - self._now()).total_seconds()) + 1
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail=f"Account temporarily locked. Try again in {wait}s.",
                headers={"Retry-After": str(wait)},
            )

    def _enforce_limits(self, ip_hash: str | None, identifier: str) -> None:
        """Reject with 429 if the failure count exceeds the configured windows."""
        since = self._now() - timedelta(seconds=settings.LOGIN_WINDOW_SECONDS)
        if ip_hash is not None:
            ip_fails = self.attempts.count_recent_failures_by_ip(ip_hash, since)
            if ip_fails >= settings.LOGIN_MAX_IP_FAILURES:
                # --- Phase F8.5 Part 9: record the rejection -----------
                self._record_rate_limit("login", "ip")
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many failed login attempts from this address. "
                    "Try again later.",
                )
        id_fails = self.attempts.count_recent_failures_by_identifier(identifier, since)
        if id_fails >= settings.LOGIN_MAX_EMAIL_FAILURES:
            # --- Phase F8.5 Part 9: record the rejection -----------
            self._record_rate_limit("login", "identifier")
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed login attempts for this account. "
                "Try again later.",
            )

    @staticmethod
    def _record_rate_limit(limiter: str, scope: str) -> None:
        """Increment the Prometheus rate-limit counter.

        Wrapped in try/except so a metrics exporter outage never turns into
        a login outage (the limiter's job is to reject — it must keep working
        even if the metrics path is broken).
        """
        try:
            from app.core.metrics import rate_limit_rejections_total

            rate_limit_rejections_total.labels(limiter=limiter, scope=scope).inc()
        except Exception:  # noqa: BLE001
            logger.exception("rate_limit_rejections_total increment failed")

    def _record_attempt(
        self,
        *,
        ip_hash: str | None,
        identifier: str,
        success: bool,
        user: User | None,
    ) -> None:
        """Insert a login_attempts row (flush only; caller commits)."""
        self.attempts.create(
            LoginAttempt(
                ip_hash=ip_hash,
                identifier=identifier,
                success=success,
                user_id=user.id if user is not None else None,
            )
        )

    def _audit(
        self, *, action: str, actor_user_id, entity_id, details: str
    ) -> None:
        """Best-effort audit row, savepoint-protected so it can never break the
        login flow."""
        from app.services.audit_log_service import AuditLogService

        AuditLogService(self.db).log_action(
            action=action,
            entity_type="user",
            actor_user_id=actor_user_id,
            entity_id=entity_id,
            details=details,
        )

    def authenticate_user(
        self,
        phone: str,
        password: str,
        client_ip: str | None = None,
    ) -> User:
        """Authenticate, enforcing per-IP / per-phone brute-force limits.

        Flow:
          1. Pre-check lockout (423 if still locked).
          2. Pre-check failure counters (429 if a window is exhausted).
          3. Verify credentials.
          4. Record the attempt (success or failure).
          5. On failure: if the phone limit is now reached, lock the account
             for LOGIN_LOCKOUT_SECONDS and audit the lockout.
          6. On success: clear any residual lockout.
          7. Single commit of the attempt (+ lockout) + audit.
        """
        phone = _validate_phone(phone)
        ip_hash = hash_client_ip(client_ip)
        user = self.repo.get_by_phone(phone)

        # 1. Active lockout on a known account short-circuits everything.
        self._check_lockout(user, phone)
        # 2. Sliding-window failure limits.
        self._enforce_limits(ip_hash, phone)

        credentials_ok = (
            user is not None
            and verify_password(password, user.password_hash)
        )

        if not credentials_ok:
            # 4. Record the failure (user may be None for unknown phones).
            self._record_attempt(
                ip_hash=ip_hash, identifier=phone, success=False, user=user
            )
            # P1-5 fix: do NOT embed the phone in the audit detail. The
            # AI Constitution prohibits PII in durable audit logs
            # (audit_logs is never purged and is exposed via
            # /admin/audit-logs). The login_attempts table already has
            # the identifier in its own column for cross-reference; the
            # audit row records only the structured fact.
            self._audit(
                action="login_failed",
                actor_user_id=None,
                entity_id=user.id if user is not None else None,
                details="Failed login attempt.",
            )
            # 5. If this failure trips the phone limit, lock the account.
            if user is not None:
                since = self._now() - timedelta(
                    seconds=settings.LOGIN_WINDOW_SECONDS
                )
                fails = self.attempts.count_recent_failures_by_identifier(
                    phone, since
                )
                if fails >= settings.LOGIN_MAX_EMAIL_FAILURES:
                    locked_until = self._now() + timedelta(
                        seconds=settings.LOGIN_LOCKOUT_SECONDS
                    )
                    self.repo.set_lockout(user, locked_until)
                    self._audit(
                        action="account_locked",
                        actor_user_id=None,
                        entity_id=user.id,
                        details=(
                            "Account locked after repeated failed logins."
                        ),
                    )
            self.db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid phone or password",
                headers={"WWW-Authenticate": "Bearer"},
            )

        # Success path.
        # Phase 16 (M1): a pharmacist whose status is not 'approved' must not
        # receive a usable token. Pending/rejected pharmacists have valid
        # credentials but no business access (every protected pharmacist route
        # gates on 'approved'); issuing them a token only enables API probing
        # and account-state inference. The check runs AFTER credential
        # verification so the failure is indistinguishable from a wrong
        # password (uniform 401 + generic message -> no enumeration).
        if user.role == "pharmacist" and user.status != "approved":
            self._record_attempt(
                ip_hash=ip_hash, identifier=phone, success=False, user=user
            )
            # P1-5 fix: do NOT embed the phone in the audit detail. The
            # user's id is already on the row as entity_id; the phone
            # never needs to be re-recorded in audit_logs (and would
            # violate the AI Constitution's "PII in logs is a privacy
            # incident" rule).
            self._audit(
                action="login_denied_non_approved_pharmacist",
                actor_user_id=None,
                entity_id=user.id,
                details=(
                    f"Denied login for non-approved pharmacist "
                    f"(status={user.status})."
                ),
            )
            self.db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid phone or password",
                headers={"WWW-Authenticate": "Bearer"},
            )

        self._record_attempt(
            ip_hash=ip_hash, identifier=phone, success=True, user=user
        )
        # 6. Clear a residual lockout if the window has passed.
        if user.locked_until is not None:
            self.repo.set_lockout(user, None)
        # Phase 14 (O5): reset the failure history for this phone. A successful
        # login proves the genuine user knows the password, so any prior failed
        # attempts in the window are no longer attack evidence — they must not
        # count toward a future lockout (defeats the priming DoS).
        self.attempts.clear_failures_for_identifier(phone)
        # P1-5 fix: do NOT embed the phone in the audit detail. The user's
        # id is the durable cross-reference; the phone would be PII in a
        # never-purged log.
        self._audit(
            action="login_success",
            actor_user_id=user.id,
            entity_id=user.id,
            details="Successful login.",
        )
        self.db.commit()
        return user

    @staticmethod
    def create_access_token(user: User) -> str:
        # Embed the current token_version so logout-all/suspend can invalidate
        # outstanding tokens (Objective 6).
        return create_access_token(
            subject=str(user.id),
            role=user.role,
            token_version=user.token_version or 0,
        )

    # ------------------------------------------------------------------
    # Token invalidation (Objective 6)
    # ------------------------------------------------------------------

    def invalidate_user_tokens(self, user: User) -> User:
        """Bump token_version so all previously issued JWTs are rejected.

        Used by the /auth/logout-all endpoint (explicit logout-all). The
        repository only flushes; this method owns the commit.
        """
        updated = self.repo.increment_token_version(user)
        cache.delete_user_auth(str(user.id))
        from app.services.audit_log_service import AuditLogService

        AuditLogService(self.db).log_action(
            action="tokens_invalidated",
            entity_type="user",
            actor_user_id=user.id,
            entity_id=user.id,
            details="User invalidated all active sessions (logout-all).",
        )
        return updated
