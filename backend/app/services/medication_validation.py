"""Medication-image AI validation provider (see AGENTS.md).

A thin abstraction that lets the request creation pipeline ask a single
question — "is this image a valid pharmacy-stock item?" — without coupling
to Ollama Cloud, Gemini, OpenRouter, NVIDIA NIM, or any future provider.
The provider returns ``True`` when the AI believes the image is a pharmacy-
stock product (e.g. a medication, medical equipment, cosmetic, baby product,
etc.) and ``False`` otherwise. Anything else (timeout, bad response, network
error) is raised as :class:`MedicationValidationError` and converted to a
503 at the service boundary.

The canonical default is Ollama Cloud (``AI_PROVIDER=ollama``). Ollama
Cloud uses a native ``/api/chat`` endpoint with Bearer auth — the request
shape is ``{model, messages, stream}`` with images passed as base64 strings
in a per-message ``images`` array. It is NOT OpenAI-compatible, so it has
its own dedicated provider class.

The same OpenAI-compatible ``/v1/chat/completions`` shape is shared between
OpenRouter and NVIDIA NIM, so a single base class drives both.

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

from app.core.ai_key_pool import KeyPool, build_key_pool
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
        """Return ``True`` iff ``image_path`` is a pharmacy-stock product image.

        ``image_path`` is a Storage-relative key (e.g.
        ``medication_requests/abc123.png``). Implementations are
        expected to read the bytes via :func:`app.core.storage.get_storage`.
        The returned bool is the answer to the only question the AI is
        allowed to answer: yes or no.
        """
        ...

    def detect_dci(self, image_path: str) -> str:
        """Return the DCI (active ingredient) for the medication in the image.

        Returns a raw string (possibly "UNKNOWN" or empty) — the caller
        normalizes and checks against the prohibited list. Implementations
        MUST raise :class:`MedicationValidationError` on transport/timeout
        errors, same as :meth:`validate`.
        """
        ...


# --- provider implementations -------------------------------------------


# Lazy-built prompt. On first call _build_prompt() reads
# MEDICATION_PROMPT_CATEGORIES from settings and builds a prompt string
# that lists the accepted pharmacy-stock categories. Empty categories
# falls back to the original "medication only" wording.
_PROMPT_CACHE: str | None = None
_DCI_PROMPT_CACHE: str | None = None


def _build_dci_prompt() -> str:
    """Build the AI prompt for DCI extraction.

    The prompt asks the model to return ONLY the DCI (active ingredient)
    in lowercase, or UNKNOWN if not determinable. This is cached separately
    from the YES/NO validation prompt.
    """
    global _DCI_PROMPT_CACHE
    if _DCI_PROMPT_CACHE is not None:
        return _DCI_PROMPT_CACHE
    prompt = (
        "You are a pharmacy expert. Look at the medication box in this image. "
        "What is its active ingredient's DCI (Denomination Commune Internationale / "
        "International Nonproprietary Name)? "
        "Return ONLY the DCI name in lowercase (e.g., 'diazepam' or 'clorazepate dipotassique'). "
        "If you cannot determine the DCI or the image is not a medication, return 'UNKNOWN'. "
        "Do not return brand or commercial names, only the DCI. No other text."
    )
    _DCI_PROMPT_CACHE = prompt
    return prompt


def _parse_dci(text: str) -> str:
    """Extract a normalized DCI string from the AI's raw response.

    Takes the first non-empty line, strips surrounding quotes/punctuation,
    lowercases via the caller. Returns empty string if the response is
    UNKNOWN or cannot be parsed.
    """
    if not text:
        return ""
    # Take first non-empty line
    for raw_line in text.splitlines():
        line = raw_line.strip().strip('"\'`').strip()
        if not line:
            continue
        # Remove trailing punctuation like period
        line = line.strip().rstrip(".,!?;:")
        if line.lower() == "unknown":
            return ""
        return line
    return ""


def _build_prompt() -> str:
    """Build the AI prompt from settings.MEDICATION_PROMPT_CATEGORIES.

    Empty -> legacy "medication only" wording (narrow).
    Non-empty -> "pharmacy product" wording listing all accepted categories.
    Result is cached on first call (settings don't change at runtime).
    """
    global _PROMPT_CACHE
    if _PROMPT_CACHE is not None:
        return _PROMPT_CACHE
    cats = (settings.MEDICATION_PROMPT_CATEGORIES or "").strip()
    reject = (
        "Prescriptions, paper documents, and screenshots are NOT pharmacy "
        "products — answer NO for those."
    )
    if not cats:
        prompt = (
            "Look at this image. Is it a photo of an actual medication product "
            "(a medication box, bottle, package, or blister pack)? "
            f"{reject} "
            "Answer with only YES or NO, nothing else."
        )
    else:
        items = [c.strip() for c in cats.split(",") if c.strip()]
        if not items:
            prompt = (
                "Look at this image. Is it a photo of an actual medication product "
                "(a medication box, bottle, package, or blister pack)? "
                f"{reject} "
                "Answer with only YES or NO, nothing else."
            )
        else:
            joined = ", ".join(items[:-1]) + ", or " + items[-1] if len(items) > 1 else items[0]
            prompt = (
                "Look at this image. Is it a photo of a pharmacy product? "
                f"Pharmacy products include: {joined}. "
                f"{reject} "
                "Answer with only YES or NO, nothing else."
            )
    _PROMPT_CACHE = prompt
    return prompt


class _OllamaProvider:
    """Ollama Cloud (https://ollama.com) — native ``/api/chat`` API.

    Ollama Cloud uses its own native API at ``https://ollama.com/api/chat``,
    NOT the OpenAI chat-completions shape. The request body is::

        {
            "model": "gemma4:31b",
            "messages": [
                {
                    "role": "user",
                    "content": "prompt text",
                    "images": ["<base64>"]
                }
            ],
            "stream": false
        }

    Auth is ``Authorization: Bearer <API_KEY>``. The response is::

        {"message": {"content": "YES"}, "done": true}

    Images are passed as base64 strings in a per-message ``images`` array,
    NOT as ``image_url`` data URLs in the content blocks (unlike the OpenAI-
    compatible providers).

    ``gemma4:31b`` is the recommended default model — it is vision-capable,
    popular on Ollama Cloud, and parallels the model previously used with
    NVIDIA NIM.

    API-key pooling: the provider holds a :class:`KeyPool` (resolved from
    ``AI_API_KEY_1..N`` with ``AI_API_KEY`` fallback) and picks the next
    key per ``validate()`` call — see :mod:`app.core.ai_key_pool`.
    """

    _ENDPOINT = "https://ollama.com/api/chat"
    _DISPLAY_NAME = "Ollama"

    def __init__(self, key_pool: KeyPool, model: str) -> None:
        self._key_pool = key_pool
        self._model = model

    def validate(self, image_path: str) -> bool:
        api_key = self._key_pool.next_key()
        body = self._build_body(image_path)
        try:
            resp = httpx.post(
                self._ENDPOINT,
                json=body,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                timeout=settings.AI_TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} request timed out."
            ) from exc
        except httpx.HTTPError as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} transport error."
            ) from exc
        if resp.status_code != 200:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} returned status {resp.status_code}."
            )
        try:
            parsed = json.loads(resp.text)
        except json.JSONDecodeError as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} returned non-JSON."
            ) from exc
        try:
            text = parsed["message"]["content"]
        except (KeyError, TypeError) as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} response missing expected fields."
            ) from exc
        return _parse_yes_no(str(text))

    def detect_dci(self, image_path: str) -> str:
        api_key = self._key_pool.next_key()
        body = self._build_dci_body(image_path)
        try:
            resp = httpx.post(
                self._ENDPOINT,
                json=body,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                timeout=settings.AI_TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} request timed out."
            ) from exc
        except httpx.HTTPError as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} transport error."
            ) from exc
        if resp.status_code != 200:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} returned status {resp.status_code}."
            )
        try:
            parsed = json.loads(resp.text)
        except json.JSONDecodeError as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} returned non-JSON."
            ) from exc
        try:
            text = parsed["message"]["content"]
        except (KeyError, TypeError) as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} response missing expected fields."
            ) from exc
        return _parse_dci(str(text))

    def _build_dci_body(self, image_path: str) -> dict:
        from app.core.storage import get_storage

        storage = get_storage()
        if not storage.exists(image_path):
            raise MedicationValidationError("Stored image no longer exists.")
        abs_path = storage.absolute_path(image_path)
        if abs_path is None:
            raise MedicationValidationError("Provider requires local storage.")
        data = Path(abs_path).read_bytes()
        b64 = base64.b64encode(data).decode("ascii")
        return {
            "model": self._model,
            "messages": [
                {
                    "role": "user",
                    "content": _build_dci_prompt(),
                    "images": [b64],
                }
            ],
            "stream": False,
        }

    def _build_body(self, image_path: str) -> dict:
        from app.core.storage import get_storage  # local import: avoids cycle

        storage = get_storage()
        if not storage.exists(image_path):
            raise MedicationValidationError("Stored image no longer exists.")
        abs_path = storage.absolute_path(image_path)
        if abs_path is None:
            raise MedicationValidationError("Provider requires local storage.")
        data = Path(abs_path).read_bytes()
        b64 = base64.b64encode(data).decode("ascii")
        return {
            "model": self._model,
            "messages": [
                {
                    "role": "user",
                    "content": _build_prompt(),
                    "images": [b64],
                }
            ],
            "stream": False,
        }


class _GeminiProvider:
    """Google Gemini implementation (Gemini 3.x ``interactions`` API).

    Endpoint: ``POST https://generativelanguage.googleapis.com/v1beta/interactions``
    Auth:    ``X-goog-api-key: <API_KEY>`` header (Gemini's documented shape;
    the legacy ``?key=`` query parameter is rejected by newer API keys).

    Gemini 3.x models (e.g. ``gemini-3.5-flash``) speak the new
    ``interactions`` protocol — the legacy ``models/{model}:generateContent``
    endpoint returns HTTP 503 for them. The interactions endpoint takes the
    model inside the request body (as ``models/<name>``) along with an
    ``input`` array of typed content blocks (``{type:"text", text}`` and
    ``{type:"image", data:<base64>, mime_type}``).

    The response is JSON with a ``steps`` array; the model's answer lives in
    the first ``model_output`` step's first ``text`` content block. We look
    for the literal token ``YES`` (case-insensitive) there; anything else is
    treated as NO. The "only YES or NO" prompt is what makes this brittle-free.
    """

    _ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions"

    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    def validate(self, image_path: str) -> bool:
        body = self._build_body(image_path)
        try:
            resp = httpx.post(
                self._ENDPOINT,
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
        return _parse_yes_no(_extract_interaction_text(resp.text))

    def detect_dci(self, image_path: str) -> str:
        body = self._build_dci_body(image_path)
        try:
            resp = httpx.post(
                self._ENDPOINT,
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
        return _parse_dci(_extract_interaction_text(resp.text))

    def _build_dci_body(self, image_path: str) -> dict:
        from app.core.storage import get_storage

        storage = get_storage()
        if not storage.exists(image_path):
            raise MedicationValidationError("Stored image no longer exists.")
        abs_path = storage.absolute_path(image_path)
        if abs_path is None:
            raise MedicationValidationError("Provider requires local storage.")
        data = Path(abs_path).read_bytes()
        b64 = base64.b64encode(data).decode("ascii")
        model_ref = (
            self._model
            if self._model.startswith("models/")
            else f"models/{self._model}"
        )
        return {
            "model": model_ref,
            "input": [
                {"type": "text", "text": _build_dci_prompt()},
                {
                    "type": "image",
                    "data": b64,
                    "mime_type": _guess_mime(image_path),
                },
            ],
        }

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
        model_ref = (
            self._model
            if self._model.startswith("models/")
            else f"models/{self._model}"
        )
        return {
            "model": model_ref,
            "input": [
                {"type": "text", "text": _build_prompt()},
                {
                    "type": "image",
                    "data": b64,
                    "mime_type": _guess_mime(image_path),
                },
            ],
        }


class _OpenAICompatibleProvider:
    """Base for OpenAI-compatible ``/v1/chat/completions`` providers.

    OpenRouter, NVIDIA NIM, OpenAI, Together, and others all speak the same
    chat completions shape: a list of messages with multimodal ``content``
    blocks (``text`` + ``image_url`` data URLs), and a response with
    ``choices[0].message.content`` carrying the model's text answer.

    Subclasses only need to set the endpoint URL. Error messages and
    request/response handling are all in one place — adding a new
    OpenAI-compatible provider is a 5-line change.

    The provider name surfaced in error logs is taken from
    :attr:`_DISPLAY_NAME` so the patient / operator sees a useful
    label (e.g. ``"OpenRouter"``) rather than a Python class name.
    """

    _ENDPOINT: str = ""  # subclass override
    _DISPLAY_NAME: str = ""  # subclass override

    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    def validate(self, image_path: str) -> bool:
        body = self._build_body(image_path)
        try:
            resp = httpx.post(
                self._ENDPOINT,
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=settings.AI_TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} request timed out."
            ) from exc
        except httpx.HTTPError as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} transport error."
            ) from exc
        if resp.status_code != 200:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} returned status {resp.status_code}."
            )
        try:
            parsed = json.loads(resp.text)
        except json.JSONDecodeError as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} returned non-JSON."
            ) from exc
        try:
            text = parsed["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} response missing expected fields."
            ) from exc
        return _parse_yes_no(str(text))

    def detect_dci(self, image_path: str) -> str:
        body = self._build_dci_body(image_path)
        try:
            resp = httpx.post(
                self._ENDPOINT,
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=settings.AI_TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} request timed out."
            ) from exc
        except httpx.HTTPError as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} transport error."
            ) from exc
        if resp.status_code != 200:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} returned status {resp.status_code}."
            )
        try:
            parsed = json.loads(resp.text)
        except json.JSONDecodeError as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} returned non-JSON."
            ) from exc
        try:
            text = parsed["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise MedicationValidationError(
                f"{self._DISPLAY_NAME} response missing expected fields."
            ) from exc
        return _parse_dci(str(text))

    def _build_dci_body(self, image_path: str) -> dict:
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
        return {
            "model": self._model,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": _build_dci_prompt()},
                        {"type": "image_url", "image_url": {"url": data_url}},
                    ],
                }
            ],
        }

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
        data_url = f"data:{_guess_mime(image_path)};base64,{b64}"
        return {
            "model": self._model,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": _build_prompt()},
                        {"type": "image_url", "image_url": {"url": data_url}},
                    ],
                }
            ],
        }


class _OpenRouterProvider(_OpenAICompatibleProvider):
    """OpenRouter (https://openrouter.ai).

    OpenRouter exposes the OpenAI-compatible chat completions API at
    ``/api/v1/chat/completions``. We use vision-capable models routed
    through OpenRouter's free/paid catalog.
    """

    _ENDPOINT = "https://openrouter.ai/api/v1/chat/completions"
    _DISPLAY_NAME = "OpenRouter"


class _NvidiaProvider(_OpenAICompatibleProvider):
    """NVIDIA NIM (https://integrate.api.nvidia.com).

    NVIDIA's hosted inference API mirrors the OpenAI chat completions
    shape — the same body, the same Bearer auth, the same
    ``choices[0].message.content`` response. Auth header is
    ``Authorization: Bearer nvapi-...`` (NVIDIA's own API key format).
    """

    _ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions"
    _DISPLAY_NAME = "NVIDIA"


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


def _extract_interaction_text(raw: str) -> str:
    """Pull the model's text answer out of an interactions-API response.

    The Gemini 3.x ``interactions`` endpoint returns JSON shaped like::

        {"steps": [
            {"type": "thought", ...},
            {"type": "model_output", "content": [
                {"type": "text", "text": "YES"}
            ]}
        ]}

    We walk the steps from the end (the final model answer is what
    matters; thought steps are reasoning tokens we don't care about),
    find the last ``model_output`` step, and return the concatenation
    of its ``text`` content blocks.

    Any parse failure (non-JSON body, missing keys, unexpected shape)
    falls back to returning the raw text so :func:`_parse_yes_no` can
    still scan it for a YES/NO token. This keeps the worst case at
    "patient has to retry", never a 500.
    """
    try:
        parsed = json.loads(raw)
    except (json.JSONDecodeError, ValueError):
        return raw
    steps = parsed.get("steps") if isinstance(parsed, dict) else None
    if not isinstance(steps, list) or not steps:
        return raw
    for step in reversed(steps):
        if not isinstance(step, dict) or step.get("type") != "model_output":
            continue
        content = step.get("content")
        if not isinstance(content, list):
            continue
        texts = [
            block.get("text", "")
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        ]
        joined = " ".join(t for t in texts if isinstance(t, str) and t)
        if joined:
            return joined
    return raw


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

    When AI validation is enabled, Ollama Cloud (``AI_PROVIDER=ollama``)
    is the canonical default — it's the first branch in the dispatch order,
    the default in ``.env.example``, and the recommended choice for
    production. Gemini, OpenRouter, and NVIDIA NIM remain available as
    alternates via ``AI_PROVIDER``.

    Switching providers requires no code change — only the env vars.
    """
    name = (settings.AI_PROVIDER or "").strip().lower()
    if not name:
        return None
    if name == "ollama":
        # ``gemma4:31b`` is a vision-capable cloud model on Ollama Cloud
        # (https://ollama.com). Ollama is the canonical default for this
        # validation step: native /api/chat, Bearer auth, generous free
        # tier for cloud model inference. The per-message ``images`` array
        # carries base64-encoded image data.
        #
        # Ollama supports a round-robin key pool via AI_API_KEY_1..N (with
        # legacy AI_API_KEY as fallback) so per-key rate limits can be
        # spread across several keys.
        pool = build_key_pool(settings.AI_API_KEY, "AI_API_KEY")
        if not pool:
            logger.warning(
                "AI_PROVIDER=%r configured but no AI API key is set "
                "(AI_API_KEY or AI_API_KEY_n); medication AI validation "
                "disabled.",
                name,
            )
            return None
        model = settings.AI_MODEL or "gemma4:31b"
        return _OllamaProvider(KeyPool(pool), model)
    if not settings.AI_API_KEY:
        logger.warning(
            "AI_PROVIDER=%r configured but AI_API_KEY is empty; "
            "medication AI validation disabled.",
            name,
        )
        return None
    if name == "nvidia":
        # ``minimaxai/minimax-m3`` is a vision-capable model on NVIDIA NIM
        # (https://integrate.api.nvidia.com). OpenAI-compatible, pay-as-you-go
        # with a generous free tier, and the request shape is shared with
        # OpenRouter / Together / OpenAI itself.
        model = settings.AI_MODEL or "minimaxai/minimax-m3"
        return _NvidiaProvider(settings.AI_API_KEY, model)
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
        "AI_PROVIDER=%r is not a known provider (expected 'ollama', "
        "'nvidia', 'gemini', or 'openrouter'); medication AI validation "
        "disabled.",
        name,
    )
    return None
