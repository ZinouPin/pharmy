import asyncio
import logging
from typing import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import Response, StreamingResponse
from jwt import PyJWTError as JWTError
from sqlalchemy.orm import Session

from app.api.deps import _build_cached_user, _check_auth_state, get_current_user

from app.core.notification_bus import NotificationEvent, bus
from app.core.security import decode_access_token
from app.database.session import get_db
from app.models.user import User
from app.repositories.user_repository import UserRepository
from app.schemas.notification import (
    MarkAllReadResult,
    NotificationRead,
    UnreadCount,
)
from app.services.cache_service import cache
from app.services.notification_service import NotificationService

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/notifications", tags=["notifications"])


def _resolve_user_for_stream(
    request: Request,
    db: Session = Depends(get_db),
) -> User:
    """Resolve the SSE-auth user from the ``Authorization`` header ONLY.

    The browser's native ``EventSource`` API cannot set custom headers,
    so the frontend uses a fetch-based SSE client (``lib/sseClient.ts``)
    that sends the JWT in the ``Authorization`` header.  The token must
    NEVER travel in the URL query string — URLs are recorded in
    reverse-proxy access logs, APM tools, and the ``Referer`` header.

    This dependency duplicates the work of ``get_current_user`` rather
    than calling it: ``get_current_user`` depends on ``oauth2_scheme``,
    which only inspects the ``Authorization`` header.  Keeping a separate
    resolver avoids coupling the SSE path to the OAuth2 scheme's
    auto-generated 401 semantics.
    """
    auth_header = request.headers.get("authorization")
    raw_token: str | None = None
    if auth_header and auth_header.lower().startswith("bearer "):
        raw_token = auth_header.split(" ", 1)[1].strip()

    credentials_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if not raw_token:
        raise credentials_exc

    try:
        payload = decode_access_token(raw_token)
        user_id = payload.get("sub")
        if not user_id:
            raise credentials_exc
    except JWTError:
        raise credentials_exc

    token_ver = payload.get("ver")
    if token_ver is None:
        raise credentials_exc

    # ENG-013: read-through auth-info cache. Rules live in _check_auth_state so
    # the per-request check (get_current_user) and this SSE auth stay identical.
    cached = cache.get_user_auth(user_id)
    if cached is not None:
        reason = _check_auth_state(int(token_ver), cached)
        if reason == "token_version":
            raise credentials_exc
        if reason == "suspended":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Account suspended",
            )
        if reason == "inactive":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Inactive user",
            )
        return _build_cached_user(user_id, cached)

    user = UserRepository(db).get_by_id(user_id)
    if user is None:
        raise credentials_exc
    info = {
        "token_version": user.token_version or 0,
        "status": user.status,
        "role": user.role,
    }
    reason = _check_auth_state(int(token_ver), info)
    if reason == "token_version":
        raise credentials_exc
    if reason == "suspended":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account suspended",
        )
    if reason == "inactive":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Inactive user",
        )
    cache.set_user_auth(
        user_id,
        {**info, "phone": user.phone, "name": user.name},
    )
    return user


@router.get("", response_model=list[NotificationRead])
def list_notifications(
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> list[NotificationRead]:
    """List the authenticated user's notifications, newest first, paginated."""
    items = NotificationService(db).get_notifications(user, limit=limit, offset=offset)
    return items


@router.get("/unread-count", response_model=UnreadCount)
def unread_count(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> UnreadCount:
    """Count of the authenticated user's unread notifications."""
    return UnreadCount(unread_count=NotificationService(db).get_unread_count(user))


@router.post("/{notification_id}/read", response_model=NotificationRead)
def mark_notification_read(
    notification_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> NotificationRead:
    """Mark a notification as read. Only the owner may do this (others -> 403)."""
    notification = NotificationService(db).mark_notification_read(notification_id, user)
    return NotificationRead.model_validate(notification)


@router.post("/read-all", response_model=MarkAllReadResult)
def mark_all_read(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> MarkAllReadResult:
    """Flip every unread notification owned by the caller to read in one UPDATE.

    Bulk operation — useful for the bell dropdown's "Mark all read" affordance.
    Idempotent: returns ``updated_count=0`` if nothing was unread.
    """
    updated_count = NotificationService(db).mark_all_read(user)
    return MarkAllReadResult(updated_count=updated_count)


# How often we send a SSE keep-alive comment. Browsers / proxies will close
# idle connections after ~30-60s; a periodic comment keeps the socket warm
# without forcing the client to think anything changed. Value chosen so the
# interval is well below nginx's default `proxy_read_timeout` (60s) and
# shorter than the typical browser-side EventSource reconnect-on-error
# delay.
SSE_KEEPALIVE_SECONDS = 15.0


async def _event_stream(
    user_id: str,
    token_ver: int,
    request: Request,
    session_factory,
) -> AsyncIterator[bytes]:
    """Yield SSE frames for a single EventSource connection.

    Protocol:
      * An initial `connected` event so the client knows the channel is up.
      * Then a loop that:
          - waits for either the next queued event OR a keep-alive tick,
          - yields the event frame (or a `: keep-alive\\n\\n` comment).
      * Exits when the client disconnects (``request.is_disconnected()``).

    F7.1 — periodically revalidates the user's auth state (every
    ``SSE_REVALIDATE_INTERVAL_SECONDS``) so a suspend / logout-all / deletion
    that happens AFTER connect takes effect on this already-open connection.
    On failure the stream emits an ``auth_expired`` event (so the browser can
    distinguish it from a network drop — EventSource exposes no status code)
    and then returns; the surrounding ``finally`` unsubscribes from the bus so
    no zombie connection remains.
    """
    from app.api.deps import revalidate_user_auth
    from app.core.config import settings

    revalidate_interval = getattr(
        settings, "SSE_REVALIDATE_INTERVAL_SECONDS", 45
    )

    # Send the initial frame so the client's `onopen` fires immediately.
    yield bus.encode_sse(
        NotificationEvent(type="connected", payload={"user_id": user_id})
    )

    sub = bus.subscribe(user_id)
    # Phase F9.1 Part 3: bump the active-connections gauge. The
    # symmetric decrement lives in the ``finally`` below. Best-effort
    # so a metrics outage cannot break the SSE stream.
    try:
        from app.core.metrics import sse_active_connections

        sse_active_connections.inc()
    except Exception:  # noqa: BLE001
        pass
    last_revalidated = asyncio.get_event_loop().time()
    # Non-overlap guard: at most ONE revalidation runs at a time. If the
    # previous check is still in flight when the next interval elapses, the
    # new tick is skipped rather than launching a second concurrent check
    # (prevents duplicated disconnect logic / concurrent DB access under
    # event-loop delays).
    revalidating = False
    try:
        while True:
            # Bail out if the client goes away (closed tab, network drop).
            if await request.is_disconnected():
                logger.debug("sse client disconnected user=%s", user_id)
                return

            # Revalidation tick — runs on EVERY iteration, not just when the
            # queue is empty. Previously this lived inside the
            # ``except asyncio.TimeoutError`` branch, so a connection that
            # kept receiving events (>=1 every keep-alive window) NEVER
            # revalidated — a revoked token on an active stream stayed live
            # indefinitely. Moving it to the top of the loop guarantees the
            # check fires at least once per revalidate_interval regardless
            # of traffic. The non-overlap guard prevents concurrent checks.
            now = asyncio.get_event_loop().time()
            if not revalidating and (now - last_revalidated) >= revalidate_interval:
                revalidating = True
                last_revalidated = now
                try:
                    ok, reason = await asyncio.to_thread(
                        _revalidate, session_factory, user_id, token_ver
                    )
                except Exception:
                    # Best-effort: a transient DB error must NOT kick the
                    # user. Log and continue (fail-open, like the cache).
                    logger.warning(
                        "sse revalidation error user=%s", user_id,
                        exc_info=True,
                    )
                    ok, reason = True, ""
                finally:
                    revalidating = False
                if not ok:
                    # Tell the browser THIS was an auth failure (not a
                    # network drop) so it stops reconnecting, then close.
                    yield bus.encode_sse(
                        NotificationEvent(
                            type="auth_expired",
                            payload={"reason": reason or "expired"},
                        )
                    )
                    logger.info(
                        "sse auth_expired user=%s reason=%s", user_id, reason
                    )
                    return

            try:
                # Race: next event vs. keep-alive tick. asyncio.wait returns
                # when the FIRST of its arguments completes. We deliberately
                # do NOT cancel the loser — its task is harmless and will
                # be re-entered on the next iteration.
                event = await asyncio.wait_for(sub.queue.get(), timeout=SSE_KEEPALIVE_SECONDS)
            except asyncio.TimeoutError:
                # SSE comment lines (start with `:`) are ignored by the
                # EventSource API but still flush the socket, which is
                # exactly what we want for a keep-alive.
                yield b": keep-alive\n\n"
                continue

            # Phase F9 Part 4: graceful SSE drain. The lifespan
            # shutdown calls ``bus.close_all()`` which enqueues a
            # ``type="shutdown"`` sentinel into every subscriber's
            # queue. We treat it as a clean close — emit nothing
            # and exit the loop. The client's EventSource sees a
            # normal stream end and reconnects on its next interval.
            if event.type == "shutdown":
                logger.debug("sse drain user=%s", user_id)
                return
            yield bus.encode_sse(event)
    except asyncio.CancelledError:
        # The server is shutting down the connection (e.g. app reload).
        # Re-raise so the ASGI machinery cleans up; unsubscribe is handled
        # by the surrounding `finally`.
        raise
    finally:
        # Phase F9.1 Part 3: symmetric decrement for the active
        # connections gauge. We use a guarded try/except because
        # ``sse_active_connections`` may have been imported at the
        # top of the function already — and on a metrics-disabled
        # deployment, it never was.
        bus.unsubscribe(sub)
        try:
            from app.core.metrics import sse_active_connections as _g

            _g.dec()
        except (NameError, ImportError):
            pass
        except Exception:  # noqa: BLE001
            pass


def _revalidate(session_factory, user_id: str, token_ver: int) -> tuple[bool, str]:
    """Open a short-lived DB session and run the auth revalidation.

    Runs in a worker thread (via ``asyncio.to_thread``) so the event loop is
    not blocked by the DB round-trip. The session is closed immediately so no
    connection is held while the stream idles.
    """
    from app.api.deps import revalidate_user_auth

    session = session_factory()
    try:
        return revalidate_user_auth(user_id, token_ver, session)
    finally:
        session.close()


@router.get("/stream")
async def stream_notifications(
    request: Request,
    user: User = Depends(_resolve_user_for_stream),
) -> StreamingResponse:
    """Server-Sent Events stream of the user's notification events.

    Each notification created via ``NotificationService.notify_user`` is
    pushed to every open connection owned by the same user. The SSE
    transport is fetch-based (``lib/sseClient.ts``) and has no built-in
    reconnect; the frontend consumer (``useNotificationStream``)
    implements an exponential-backoff reconnect loop. See AGENTS.md
    "SSE auto-reconnect".

    Auth
    ----
    Accepts the JWT via the ``Authorization`` Bearer header ONLY.
    The token must NEVER travel in the URL query string — see
    ``_resolve_user_for_stream``.
    """
    user_id = str(user.id)
    logger.info("sse connect user=%s", user_id)

    # Per-user connection cap (F9.2 — anti-resource-exhaustion). A user (or
    # an attacker with a stolen token) opening unbounded tabs would create
    # one in-memory subscriber + bounded asyncio.Queue per tab, exhausting
    # memory and file descriptors. Reject new connections over the cap with
    # 429 so the browser's EventSource backs off. The count is checked
    # AGAINST already-subscribed connections; the subscribe itself happens
    # inside _event_stream, so a transient race may let one extra through —
    # acceptable for a DoS-mitigation control, not a hard security boundary.
    from app.core.config import settings

    max_conn = getattr(settings, "MAX_SSE_CONNECTIONS_PER_USER", 5)
    if max_conn and bus.subscriber_count(user_id) >= max_conn:
        logger.warning(
            "sse connection rejected user=%s open=%d cap=%d",
            user_id,
            bus.subscriber_count(user_id),
            max_conn,
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many active notification streams for this account. "
            "Close an existing tab and retry.",
        )

    headers = {
        # Disable proxy buffering so events reach the client immediately.
        # Nginx respects this; other proxies may ignore it but won't break.
        "X-Accel-Buffering": "no",
        "Cache-Control": "no-cache",
    }
    # SessionLocal is passed as a factory so _event_stream can open a fresh,
    # short-lived session per revalidation tick (the request's own session is
    # closed once the dependency resolution finishes; the stream outlives it).
    from app.database.session import SessionLocal

    return StreamingResponse(
        _event_stream(user_id, user.token_version or 0, request, SessionLocal),
        media_type="text/event-stream",
        headers=headers,
    )
