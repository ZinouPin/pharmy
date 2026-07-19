"""Medication-image AI validation provider (see AGENTS.md).

A thin abstraction that lets the request creation pipeline ask a single
question — "is this image a medication product?" — without coupling to
Gemini, OpenRouter, or any future provider. The provider returns ``True``
when the AI believes the image is a medication product and ``False``
otherwise. Anything else (timeout, bad response, network error) is
raised as :class:`MedicationValidationError` and converted to a 503 at
the service boundary.

The provider is selected at request time via the :func:`get_provider`
factory, which reads :attr:`app.core.config.Settings.AI_PROVIDER` and
returns ``None`` when the env var is empty. A ``None`` provider means
"no AI check" — the create path passes through unchanged. This is the
default in dev/CI and matches the existing pattern (empty ``REDIS_URL``
disables cache; empty ``AI_PROVIDER`` disables AI validation).
"""
from __future__ import annotations

import base64
import json
import logging
from pathlib import Path
from typing import Protocol

import httpx

from app.core.config import settings


logger = logging.getLogger(__name__)


# --- public errors -------------------------------------------------------


class MedicationValidationError(RuntimeError):
    """Raised when the AI provider can't answer the medication-question.

    Wrapped to 503 at the service boundary so the patient sees a friendly
    "try again later" — NEVER a leaked provider message (which could
    expose API keys, model names, or internal prompt fragments).
    """


# --- provider contract ---------------------------------------------------


class MedicationValidationProvider(Protocol):
    """Single-method contract for any medication-image validator.

    Implementations MUST raise :class:`MedicationValidationError` on
    any non-success path (timeout, transport error, non-2xx response,
    malformed body, refusal to answer). Returning ``False`` is the
    normal "the image is not a medication" outcome and is NOT an error.
    """

    def validate(self, image_path: str) -> bool:
        """Return ``True`` iff ``image_path`` is a medication product image.

        ``image_path`` is a Storage-relative key (e.g.
        ``medication_requests/abc123.png``). Implementations are
        expected to read the bytes via :func:`app.core.storage.get_storage`.
        The returned bool is the answer to the only question the AI is
        allowed to answer: yes or no.
        """
        ...


# --- provider implementations -------------------------------------------


# A deliberately minimal prompt. The AI is asked ONE question; it is
# NOT asked to read text, identify the medication, classify the disease,
# or give medical advice. Locking the prompt to a single binary answer
# keeps the response shape trivial to parse and the surface area small.
_MEDICATION_PROMPT = (
    "Look at this image. Is it a photo of an actual medication product "
    "(a medication box, bottle, package, or blister pack)? "
    "Answer with only YES or NO, nothing else."
)


class _GeminiProvider:
    """Google Gemini implementation.

    Endpoint: ``POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent``
    Auth:    ``X-goog-api-key: <API_KEY>`` header (Gemini's documented shape;
    the legacy ``?key=`` query parameter is rejected by newer API keys).

    The response shape is JSON with a nested ``candidates[0].content.parts[0].text``.
    We look for the literal token ``YES`` (case-insensitive) in the first
    text part; anything else is treated as NO. The "only YES or NO" prompt
    is what makes this brittle-free.
    """

    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    def validate(self, image_path: str) -> bool:
        body = self._build_body(image_path)
        url = (
            "https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self._model}:generateContent"
        )
        try:
            resp = httpx.post(
                url,
                json=body,
                headers={
                    "X-goog-api-key": self._api_key,
                    "Content-Type": "application/json",
                },
                timeout=settings.AI_TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise MedicationValidationError("Gemini request timed out.") from exc
        except httpx.HTTPError as exc:
            raise MedicationValidationError("Gemini transport error.") from exc
        if resp.status_code != 200:
            raise MedicationValidationError(
                f"Gemini returned status {resp.status_code}."
            )
        return _parse_yes_no(resp.text)

    def _build_body(self, image_path: str) -> dict:
        from app.core.storage import get_storage  # local import: avoids cycle

        storage = get_storage()
        if not storage.exists(image_path):
            raise MedicationValidationError("Stored image no longer exists.")
        abs_path = storage.absolute_path(image_path)
        if abs_path is None:
            # Remote storage: we don't try to read the bytes here. A future
            # S3 implementation can read via storage.open and base64 the
            # returned file-like. For now the LocalStorage code path is
            # the only one we support.
            raise MedicationValidationError("Provider requires local storage.")
        data = Path(abs_path).read_bytes()
        b64 = base64.b64encode(data).decode("ascii")
        return {
            "contents": [
                {
                    "parts": [
                        {"text": _MEDICATION_PROMPT},
                        {
                            "inline_data": {
                                "mime_type": _guess_mime(image_path),
                                "data": b64,
                            }
                        },
                    ]
                }
            ]
        }


class _OpenRouterProvider:
    """OpenRouter implementation.

    Endpoint: ``POST https://openrouter.ai/api/v1/chat/completions``
    Auth:    ``Authorization: Bearer <API_KEY>``

    OpenRouter exposes an OpenAI-compatible chat completions API; we use
    vision-capable models. The response shape is
    ``choices[0].message.content`` — a plain string. Same YES/NO parse.
    """

    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    def validate(self, image_path: str) -> bool:
        from app.core.storage import get_storage

        storage = get_storage()
        if not storage.exists(image_path):
            raise MedicationValidationError("Stored image no longer exists.")
        abs_path = storage.absolute_path(image_path)
        if abs_path is None:
            raise MedicationValidationError("Provider requires local storage.")
        data = Path(abs_path).read_bytes()
        b64 = base64.b64encode(data).decode("ascii")
        data_url = f"data:{_guess_mime(image_path)};base64,{b64}"
        body = {
            "model": self._model,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": _MEDICATION_PROMPT},
                        {"type": "image_url", "image_url": {"url": data_url}},
                    ],
                }
            ],
        }
        try:
            resp = httpx.post(
                "https://openrouter.ai/api/v1/chat/completions",
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=settings.AI_TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise MedicationValidationError("OpenRouter request timed out.") from exc
        except httpx.HTTPError as exc:
            raise MedicationValidationError("OpenRouter transport error.") from exc
        if resp.status_code != 200:
            raise MedicationValidationError(
                f"OpenRouter returned status {resp.status_code}."
            )
        try:
            parsed = json.loads(resp.text)
        except json.JSONDecodeError as exc:
            raise MedicationValidationError("OpenRouter returned non-JSON.") from exc
        try:
            text = parsed["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise MedicationValidationError(
                "OpenRouter response missing expected fields."
            ) from exc
        return _parse_yes_no(str(text))


# --- helpers --------------------------------------------------------------


def _parse_yes_no(text: str) -> bool:
    """Parse the AI's one-word answer. Anything that isn't YES is NO.

    The "only YES or NO" prompt makes the parse trivial. We tolerate
    leading/trailing whitespace, surrounding quotes, and uppercase/lowercase
    variants. Any other shape (multi-line response, refusal, etc.) is
    treated as NO — the worst case is the patient being asked to retake
    a photo, never a leaked internal error.
    """
    if not text:
        return False
    # Look at the first non-whitespace token.
    for token in text.replace('"', " ").split():
        upper = token.upper().rstrip(".,!?;:")
        if upper == "YES":
            return True
        if upper == "NO":
            return False
    return False


def _guess_mime(image_path: str) -> str:
    """Map the on-disk extension to a MIME type for the API call.

    Falls back to ``image/jpeg`` since the upload pipeline already enforced
    a real JPEG/PNG/WEBP. The AI provider only needs a reasonable default
    for the inline_data block.
    """
    ext = Path(image_path).suffix.lower().lstrip(".")
    return {
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "jfif": "image/jpeg",
        "png": "image/png",
        "webp": "image/webp",
        "heic": "image/heic",
        "heif": "image/heif",
    }.get(ext, "image/jpeg")


# --- factory --------------------------------------------------------------


def get_provider() -> MedicationValidationProvider | None:
    """Resolve the configured provider, or ``None`` when AI validation is off.

    Reads :attr:`Settings.AI_PROVIDER`. Empty -> no provider (the create
    pipeline skips the check; this is the dev/CI default). Unknown ->
    logs a warning and returns ``None`` so the app keeps running. Missing
    API key for a configured provider -> also ``None`` (logged warning).

    Switching providers requires no code change — only the env vars.
    """
    name = (settings.AI_PROVIDER or "").strip().lower()
    if not name:
        return None
    if not settings.AI_API_KEY:
        logger.warning(
            "AI_PROVIDER=%r configured but AI_API_KEY is empty; "
            "medication AI validation disabled.",
            name,
        )
        return None
    if name == "gemini":
        # ``gemini-flash-latest`` is the always-current alias that Google
        # publishes for the latest stable Flash model. Using it (rather
        # than pinning a dated version like 1.5/2.0/2.5) keeps the provider
        # future-proof without a code change.
        model = settings.AI_MODEL or "gemini-flash-latest"
        return _GeminiProvider(settings.AI_API_KEY, model)
    if name == "openrouter":
        model = settings.AI_MODEL or "google/gemini-2.0-flash-001"
        return _OpenRouterProvider(settings.AI_API_KEY, model)
    logger.warning(
        "AI_PROVIDER=%r is not a known provider (expected 'gemini' or "
        "'openrouter'); medication AI validation disabled.",
        name,
    )
    return None
