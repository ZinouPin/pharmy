"""Compliance AI detection provider (see AI_Compliance_Review_Implementation_Spec.md).

A thin abstraction that lets the prescription creation pipeline ask a vision
provider to report which configured indicators are present on a REDACTED
prescription image — WITHOUT ever making a medical or legal determination.

The AI is ONLY a vision detector. It reports a map of indicator →
``{"detected": bool, "confidence": float}``. The backend evaluates that
report against a configurable threshold (minimum indicators, minimum
confidence). The AI NEVER decides whether a prescription is psychotropic;
that decision is always made by a human admin.

Architecture mirrors ``medication_validation.py`` exactly:
- ``ComplianceDetectionProvider`` Protocol (single ``detect`` method)
- ``_OllamaComplianceProvider`` (Ollama Cloud native ``/api/chat`` API)
- ``_GeminiComplianceProvider`` (Gemini 3.x interactions API)
- ``_OpenAICompatibleComplianceProvider`` base + ``_OpenRouterComplianceProvider``
- ``get_compliance_provider()`` factory reading ``COMPLIANCE_AI_PROVIDER``

Key difference from medication validation:
- Returns a **dict** (indicator report), not a bool.
- The prompt is **dynamic** — generated from ``settings.COMPLIANCE_INDICATORS``.
- **Fail-closed**: when the provider is configured but the call fails, the
  caller routes the request to compliance review (never lets it through).
  This is the opposite of medication validation, which fails open (503 retry).
"""
from __future__ import annotations

import base64
import json
import logging
import re
from pathlib import Path
from typing import Protocol

import httpx

from app.core.ai_key_pool import KeyPool, build_key_pool
from app.core.config import settings


logger = logging.getLogger(__name__)


# --- public errors -------------------------------------------------------


class ComplianceDetectionError(RuntimeError):
    """Raised when the AI provider can't produce an indicator report.

    The caller MUST treat this as fail-closed: route the request to the
    compliance review queue so a human admin decides. Never leak the error
    message to the patient.
    """


# --- provider contract ---------------------------------------------------


class ComplianceDetectionProvider(Protocol):
    """Single-method contract for any compliance-detection vision provider.

    Implementations MUST raise :class:`ComplianceDetectionError` on any
    non-success path (timeout, transport error, non-2xx response, malformed
    body). Returning a valid dict is the only success path.
    """

    def detect(self, image_path: str) -> dict[str, dict]:
        """Return an indicator report for the image at ``image_path``.

        The returned dict maps each configured indicator name to a
        ``{"detected": bool, "confidence": float}`` sub-dict.
        ``image_path`` is a Storage-relative key.
        """
        ...


# --- provider implementations -------------------------------------------


# Per-indicator descriptions. The AI is a vision model and benefits from
# a short hint about what each indicator looks like — the bare key
# ("yellow_prescription", "n_serie") is ambiguous, especially for the
# Algerian official prescription form. Update this map when adding a new
# indicator to ``COMPLIANCE_INDICATORS``.
_INDICATOR_DESCRIPTIONS: dict[str, str] = {
    "yellow_prescription": (
        "the paper has any yellow tint, hue, or border (Algerian official "
        "prescription form). Count it as DETECTED even if the yellow paper "
        "is mostly covered by a white paper on top — a sliver of yellow "
        "showing at the edge counts."
    ),
    "address": (
        "a patient address field (street, city, postal code), usually "
        "labeled 'Adresse', 'Address', or 'العنوان'."
    ),
    "n_serie": (
        "a prescription serial number, usually labeled 'N°', 'No.', or 'رقم' "
        "followed by digits. Also includes 'Ordonnance N°' which is the "
        "prescription number on Algerian official forms."
    ),
    "n_ordre": (
        "a doctor order number, usually labeled 'N° d'Ordre' or 'رقم الترتيب' "
        "followed by digits, identifying the prescribing physician."
    ),
    "sex": (
        "a patient sex/gender field, usually labeled 'Sexe', 'Sex', or 'الجنس'."
    ),
    "patient_name": (
        "a visible patient name written on the prescription — either a "
        "handwritten or printed name in a field labeled 'Nom du patient', "
        "'Nom', 'Patient', 'اسم المريض', 'الاسم', 'اللقب', or 'المريض'. "
        "Any clearly readable personal name counts, even without a label."
    ),
}


def _build_prompt(indicators: list[str]) -> str:
    """Build the detection prompt from the configured indicator list.

    The prompt asks the AI to report each indicator's presence and a
    confidence score, formatted as strict JSON. The AI is explicitly told
    NOT to make medical or legal conclusions — it is only a vision detector.

    Each indicator is accompanied by a short visual description (see
    :data:`_INDICATOR_DESCRIPTIONS`) so the AI knows what to look for.
    Indicators without a description fall back to their raw key name.
    """
    indicator_lines = "\n".join(
        f'  - "{ind}": {_INDICATOR_DESCRIPTIONS.get(ind, "(no description)")}'
        for ind in indicators
    )
    indicator_keys = ", ".join(f'"{ind}"' for ind in indicators)
    return (
        "You are a vision detector ONLY. You must NEVER make medical, legal, "
        "or regulatory conclusions. Your sole task is to report whether "
        "specific visual indicators are present in the image.\n\n"
        f"For each of the following indicators, report whether it is detected "
        f"in the image and your confidence level (0.0 to 1.0):\n{indicator_lines}\n\n"
        "Important: if an indicator is partially visible (e.g. only an edge "
        "of a yellow paper shows, or a serial number is partially obscured), "
        "report detected=true with a confidence that reflects how confident "
        "you are (0.0-1.0).\n\n"
        "Respond with ONLY a JSON object (no markdown, no explanation). "
        "The format MUST be exactly:\n"
        f'{{{indicator_keys}: {{"detected": true/false, "confidence": 0.0-1.0}}, ...}}'
    )


class _OllamaComplianceProvider:
    """Ollama Cloud (https://ollama.com) — native ``/api/chat`` API.

    Mirrors ``medication_validation._OllamaProvider`` — same request shape,
    different prompt + parser. Uses ``format: "json"`` in the request body
    to enforce structured JSON output from the model.

    ``gemma4:31b`` is the recommended default model (vision-capable,
    popular on Ollama Cloud).

    API-key pooling: the provider holds a :class:`KeyPool` (resolved from
    ``COMPLIANCE_AI_API_KEY_1..N`` with ``COMPLIANCE_AI_API_KEY`` fallback)
    and picks the next key per ``detect()`` call — see
    :mod:`app.core.ai_key_pool`.
    """

    _ENDPOINT = "https://ollama.com/api/chat"
    _DISPLAY_NAME = "Ollama"

    def __init__(self, key_pool: KeyPool, model: str) -> None:
        self._key_pool = key_pool
        self._model = model

    def detect(self, image_path: str) -> dict[str, dict]:
        api_key = self._key_pool.next_key()
        indicators = _get_indicators()
        body = self._build_body(image_path, indicators)
        try:
            resp = httpx.post(
                self._ENDPOINT,
                json=body,
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                timeout=settings.COMPLIANCE_AI_TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} request timed out."
            ) from exc
        except httpx.HTTPError as exc:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} transport error."
            ) from exc
        if resp.status_code != 200:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} returned status {resp.status_code}."
            )
        try:
            parsed = json.loads(resp.text)
        except json.JSONDecodeError as exc:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} returned non-JSON."
            ) from exc
        try:
            text = parsed["message"]["content"]
        except (KeyError, TypeError) as exc:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} response missing expected fields."
            ) from exc
        return _parse_indicator_report(str(text), indicators)

    def _build_body(self, image_path: str, indicators: list[str]) -> dict:
        from app.core.storage import get_storage

        storage = get_storage()
        if not storage.exists(image_path):
            raise ComplianceDetectionError("Stored image no longer exists.")
        abs_path = storage.absolute_path(image_path)
        if abs_path is None:
            raise ComplianceDetectionError("Provider requires local storage.")
        data = Path(abs_path).read_bytes()
        b64 = base64.b64encode(data).decode("ascii")
        return {
            "model": self._model,
            "messages": [
                {
                    "role": "user",
                    "content": _build_prompt(indicators),
                    "images": [b64],
                }
            ],
            "format": "json",
            "stream": False,
        }


class _GeminiComplianceProvider:
    """Google Gemini implementation (Gemini 3.x ``interactions`` API).

    Same endpoint shape as ``medication_validation._GeminiProvider`` — the
    only difference is the prompt (compliance indicators vs. medication
    yes/no) and the response parsing (JSON indicator map vs. YES/NO token).
    """

    _ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions"

    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    def detect(self, image_path: str) -> dict[str, dict]:
        indicators = _get_indicators()
        body = self._build_body(image_path, indicators)
        try:
            resp = httpx.post(
                self._ENDPOINT,
                json=body,
                headers={
                    "X-goog-api-key": self._api_key,
                    "Content-Type": "application/json",
                },
                timeout=settings.COMPLIANCE_AI_TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise ComplianceDetectionError("Gemini request timed out.") from exc
        except httpx.HTTPError as exc:
            raise ComplianceDetectionError("Gemini transport error.") from exc
        if resp.status_code != 200:
            raise ComplianceDetectionError(
                f"Gemini returned status {resp.status_code}."
            )
        text = _extract_interaction_text(resp.text)
        return _parse_indicator_report(text, indicators)

    def _build_body(self, image_path: str, indicators: list[str]) -> dict:
        from app.core.storage import get_storage

        storage = get_storage()
        if not storage.exists(image_path):
            raise ComplianceDetectionError("Stored image no longer exists.")
        abs_path = storage.absolute_path(image_path)
        if abs_path is None:
            raise ComplianceDetectionError("Provider requires local storage.")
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
                {"type": "text", "text": _build_prompt(indicators)},
                {
                    "type": "image",
                    "data": b64,
                    "mime_type": _guess_mime(image_path),
                },
            ],
        }


class _OpenAICompatibleComplianceProvider:
    """Base for OpenAI-compatible ``/v1/chat/completions`` providers.

    Mirrors ``medication_validation._OpenAICompatibleProvider`` — same
    request/response shape, different prompt + parser.
    """

    _ENDPOINT: str = ""
    _DISPLAY_NAME: str = ""

    def __init__(self, api_key: str, model: str) -> None:
        self._api_key = api_key
        self._model = model

    def detect(self, image_path: str) -> dict[str, dict]:
        indicators = _get_indicators()
        body = self._build_body(image_path, indicators)
        try:
            resp = httpx.post(
                self._ENDPOINT,
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
                timeout=settings.COMPLIANCE_AI_TIMEOUT_SECONDS,
            )
        except httpx.TimeoutException as exc:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} request timed out."
            ) from exc
        except httpx.HTTPError as exc:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} transport error."
            ) from exc
        if resp.status_code != 200:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} returned status {resp.status_code}."
            )
        try:
            parsed = json.loads(resp.text)
        except json.JSONDecodeError as exc:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} returned non-JSON."
            ) from exc
        try:
            text = parsed["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ComplianceDetectionError(
                f"{self._DISPLAY_NAME} response missing expected fields."
            ) from exc
        return _parse_indicator_report(str(text), indicators)

    def _build_body(self, image_path: str, indicators: list[str]) -> dict:
        from app.core.storage import get_storage

        storage = get_storage()
        if not storage.exists(image_path):
            raise ComplianceDetectionError("Stored image no longer exists.")
        abs_path = storage.absolute_path(image_path)
        if abs_path is None:
            raise ComplianceDetectionError("Provider requires local storage.")
        data = Path(abs_path).read_bytes()
        b64 = base64.b64encode(data).decode("ascii")
        data_url = f"data:{_guess_mime(image_path)};base64,{b64}"
        return {
            "model": self._model,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": _build_prompt(indicators)},
                        {"type": "image_url", "image_url": {"url": data_url}},
                    ],
                }
            ],
        }


class _OpenRouterComplianceProvider(_OpenAICompatibleComplianceProvider):
    """OpenRouter (https://openrouter.ai) — OpenAI-compatible chat completions."""

    _ENDPOINT = "https://openrouter.ai/api/v1/chat/completions"
    _DISPLAY_NAME = "OpenRouter"


class _NvidiaComplianceProvider(_OpenAICompatibleComplianceProvider):
    """NVIDIA NIM (https://integrate.api.nvidia.com).

    NVIDIA's hosted inference API mirrors the OpenAI chat completions
    shape — the same body, the same Bearer auth, the same
    ``choices[0].message.content`` response.
    """

    _ENDPOINT = "https://integrate.api.nvidia.com/v1/chat/completions"
    _DISPLAY_NAME = "NVIDIA"


# --- helpers --------------------------------------------------------------


def _get_indicators() -> list[str]:
    """Parse the comma-separated ``COMPLIANCE_INDICATORS`` setting."""
    raw = settings.COMPLIANCE_INDICATORS or ""
    return [i.strip() for i in raw.split(",") if i.strip()]


def _get_mandatory_indicators() -> list[str]:
    """Parse the comma-separated ``COMPLIANCE_MANDATORY_INDICATORS`` setting.

    A mandatory indicator, when confirmed, forces a compliance review
    regardless of the count threshold (see :func:`evaluate_compliance`).
    """
    raw = settings.COMPLIANCE_MANDATORY_INDICATORS or ""
    return [i.strip() for i in raw.split(",") if i.strip()]


def _guess_mime(image_path: str) -> str:
    """Map the on-disk extension to a MIME type for the API call."""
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


def _extract_interaction_text(raw: str) -> str:
    """Pull the model's text answer out of a Gemini interactions-API response.

    Same logic as ``medication_validation._extract_interaction_text`` —
    walks the ``steps`` array from the end, finds the last ``model_output``
    step, concatenates its ``text`` content blocks.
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


# Regex to find the first JSON object in a text blob. Tolerates markdown
# code fences (```json ... ```) and surrounding explanation text that some
# models emit despite the "ONLY JSON" instruction.
_JSON_OBJECT_RE = re.compile(r"\{[^{}]*\}", re.DOTALL)


def _parse_indicator_report(
    text: str, indicators: list[str]
) -> dict[str, dict]:
    """Parse the AI's JSON indicator report from its text response.

    The prompt asks for strict JSON, but models sometimes wrap it in markdown
    fences or add commentary. We find the first ``{...}`` block and parse it.
    Each configured indicator MUST be present in the result; missing ones
    default to ``{"detected": False, "confidence": 0.0}``.

    Raises :class:`ComplianceDetectionError` if no JSON object can be parsed.
    """
    if not text:
        raise ComplianceDetectionError("Empty response from provider.")

    # Try direct JSON parse first (ideal case: model returned pure JSON).
    candidate: dict | None = None
    try:
        direct = json.loads(text)
        if isinstance(direct, dict):
            candidate = direct
    except (json.JSONDecodeError, ValueError):
        pass

    # Fallback: extract the first {...} block (handles markdown fences + prose).
    if candidate is None:
        match = _JSON_OBJECT_RE.search(text)
        if match:
            try:
                candidate = json.loads(match.group(0))
            except (json.JSONDecodeError, ValueError):
                candidate = None

    if not isinstance(candidate, dict):
        raise ComplianceDetectionError(
            "Could not parse indicator report from provider response."
        )

    # Normalise: ensure every configured indicator is present with the
    # expected sub-dict shape. Unknown keys are dropped (defence-in-depth).
    report: dict[str, dict] = {}
    for ind in indicators:
        raw_val = candidate.get(ind)
        if isinstance(raw_val, dict):
            detected = bool(raw_val.get("detected", False))
            try:
                confidence = float(raw_val.get("confidence", 0.0))
            except (TypeError, ValueError):
                confidence = 0.0
            confidence = max(0.0, min(1.0, confidence))
        else:
            detected = False
            confidence = 0.0
        report[ind] = {"detected": detected, "confidence": confidence}
    return report


def evaluate_compliance(report: dict[str, dict]) -> bool:
    """Evaluate the AI report against the configured threshold.

    Returns ``True`` if the request should be flagged for compliance review
    when EITHER condition holds (OR-combined):

    1. **Mandatory indicator confirmed** — any indicator in
       ``COMPLIANCE_MANDATORY_INDICATORS`` is ``detected=True`` with
       ``confidence >= COMPLIANCE_MIN_CONFIDENCE`` (e.g. ``patient_name``:
       a visible patient name forces a human review even when every other
       indicator is absent).
    2. **Count threshold reached** — confirmed indicators (``detected=True``
       AND ``confidence >= COMPLIANCE_MIN_CONFIDENCE``) >=
       ``COMPLIANCE_MIN_INDICATORS``.

    A mandatory key missing from the report defaults to
    ``detected=False`` (``_parse_indicator_report`` normalisation), so a
    mis-configured mandatory indicator simply never triggers — fail-closed.
    """
    indicators = _get_indicators()
    min_confidence = settings.COMPLIANCE_MIN_CONFIDENCE
    min_indicators = settings.COMPLIANCE_MIN_INDICATORS
    confirmed = 0
    for ind in indicators:
        result = report.get(ind, {})
        if (
            result.get("detected")
            and result.get("confidence", 0.0) >= min_confidence
        ):
            confirmed += 1
    if confirmed >= min_indicators:
        return True
    # A mandatory indicator only counts if it is also one of the asked
    # indicators — a key listed in COMPLIANCE_MANDATORY_INDICATORS but not
    # in COMPLIANCE_INDICATORS is never asked about and never triggers.
    mandatory = [i for i in _get_mandatory_indicators() if i in indicators]
    for ind in mandatory:
        result = report.get(ind, {})
        if (
            result.get("detected")
            and result.get("confidence", 0.0) >= min_confidence
        ):
            return True
    return False


# --- factory --------------------------------------------------------------


def get_compliance_provider() -> ComplianceDetectionProvider | None:
    """Resolve the configured compliance provider, or ``None`` when off.

    Reads :attr:`Settings.COMPLIANCE_AI_PROVIDER`. Empty -> no provider
    (the compliance check is skipped; this is the dev/CI default). Unknown
    provider or missing API key -> logs a warning and returns ``None``.

    Switching providers requires no code change — only the env vars.
    """
    name = (settings.COMPLIANCE_AI_PROVIDER or "").strip().lower()
    if not name:
        return None
    if name == "ollama":
        # Ollama supports a round-robin key pool via
        # COMPLIANCE_AI_API_KEY_1..N (with legacy COMPLIANCE_AI_API_KEY
        # as fallback) so per-key rate limits can be spread across keys.
        pool = build_key_pool(settings.COMPLIANCE_AI_API_KEY, "COMPLIANCE_AI_API_KEY")
        if not pool:
            logger.warning(
                "COMPLIANCE_AI_PROVIDER=%r configured but no API key is set "
                "(COMPLIANCE_AI_API_KEY or COMPLIANCE_AI_API_KEY_n); "
                "compliance detection disabled.",
                name,
            )
            return None
        model = settings.COMPLIANCE_AI_MODEL or "gemma4:31b"
        return _OllamaComplianceProvider(KeyPool(pool), model)
    if not settings.COMPLIANCE_AI_API_KEY:
        logger.warning(
            "COMPLIANCE_AI_PROVIDER=%r configured but COMPLIANCE_AI_API_KEY "
            "is empty; compliance detection disabled.",
            name,
        )
        return None
    if name == "gemini":
        model = settings.COMPLIANCE_AI_MODEL or "gemini-flash-latest"
        return _GeminiComplianceProvider(settings.COMPLIANCE_AI_API_KEY, model)
    if name == "openrouter":
        model = settings.COMPLIANCE_AI_MODEL or "google/gemini-2.0-flash-001"
        return _OpenRouterComplianceProvider(
            settings.COMPLIANCE_AI_API_KEY, model
        )
    if name == "nvidia":
        model = settings.COMPLIANCE_AI_MODEL or "minimaxai/minimax-m3"
        return _NvidiaComplianceProvider(settings.COMPLIANCE_AI_API_KEY, model)
    logger.warning(
        "COMPLIANCE_AI_PROVIDER=%r is not a known provider (expected "
        "'ollama', 'gemini', 'openrouter', or 'nvidia'); compliance "
        "detection disabled.",
        name,
    )
    return None
