"""Network helpers for the login brute-force limiter (Objective 2)."""
import hashlib

from starlette.requests import Request

from app.core.config import settings


def get_client_ip(request: Request) -> str | None:
    """Extract the verified client IP from the request.

    Security model (ENG-004):
        The app NEVER reads ``X-Forwarded-For`` directly — that header is
        trivially spoofed by clients.  Instead it relies on ``request.client``,
        which the ASGI server (uvicorn) populates from the TCP peer.

        In production, uvicorn is started with ``--proxy-headers`` and
        ``--forwarded-allow-ips`` restricted to the nginx subnet.  When a
        trusted proxy is the TCP peer, uvicorn replaces ``request.client.host``
        with the real client IP taken from ``X-Forwarded-For`` (which the proxy
        set from ``$remote_addr``, so it is authoritative).

        In development (no ``--proxy-headers``), ``request.client.host`` is
        always the direct TCP peer and cannot be spoofed.

    Returns:
        The verified client IP string, or ``None`` if the connection info is
        unavailable (should not happen in normal operation).
    """
    if request.client is not None:
        return request.client.host
    return None


def hash_client_ip(client_ip: str | None) -> str | None:
    """Return a salted SHA-256 hex digest of the client IP, or None.

    The raw IP is never persisted at rest.  The salt is the dedicated
    ``IP_HASH_SALT`` setting (or ``JWT_SECRET_KEY`` as a fallback for
    backward compatibility).  A distinct salt means rotating the JWT secret
    does NOT invalidate stored rate-limit IP hashes.  New deployments
    SHOULD set ``IP_HASH_SALT`` to a unique random value.
    """
    if not client_ip:
        return None
    salt = settings.IP_HASH_SALT or settings.JWT_SECRET_KEY
    digest = hashlib.sha256(
        (salt + "|" + client_ip).encode("utf-8")
    ).hexdigest()
    return digest
