"""Tests for the medication-request ``request_type`` discriminator.

Two request types share a single ``medication_requests`` table:
  * ``prescription`` — the existing flow (OCR + redaction + manual review).
    Default for every legacy row; no change in behaviour.
  * ``medication``  — a photo of an actual medication product, validated
    by a server-side AI call (no OCR, no redaction, no manual review).
    Same lifecycle, same image column, same notifications, same
    privacy + wilaya rules.

This file pins:
  * The default is ``prescription`` (backward compat).
  * The Medication flow runs the AI provider, accepts on True, rejects
    on False, and surfaces provider errors as 503.
  * The router's wire field is exactly ``request_type`` with the right
    allowed values.
  * The pharmacist search honours the ``request_type`` filter.
  * The Prescription flow is byte-for-byte unchanged (regression).
"""
from __future__ import annotations

import io
import json
from unittest import mock

import pytest


# --- helpers -------------------------------------------------------------


def _png() -> dict:
    return {
        "image": (
            "x.png",
            io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200),
            "image/png",
        )
    }


def _create_patient_and_login(client, db_session, phone: str):
    from app.core.security import hash_password
    from app.models.user import User

    u = User(
        name="Test",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    r = client.post(
        "/auth/login",
        json={"phone": phone, "password": "SuperSecret1"},
    )
    assert r.status_code == 200, r.text
    return u, {"Authorization": f"Bearer {r.json()['access_token']}"}


def _create_pharmacist_with_profile(db_session, phone: str) -> tuple:
    """Approved pharmacist with a wilaya_codes profile for /requests/search."""
    from app.core.security import hash_password
    from app.models.pharmacist_profile import PharmacistProfile
    from app.models.user import User

    u = User(
        name="Pharm",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="pharmacist",
        status="approved",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    db_session.add(
        PharmacistProfile(
            user_id=u.id,
            pharmacy_name="P",
            pharmacy_address="A",
            wilaya_codes=",19,",
        )
    )
    db_session.commit()
    r = (
        __import__("fastapi.testclient", fromlist=["TestClient"])
        .TestClient(__import__("app.main", fromlist=["app"]).app)
        .post("/auth/login", json={"phone": phone, "password": "SuperSecret1"})
    )
    assert r.status_code == 200, r.text
    return u, {"Authorization": f"Bearer {r.json()['access_token']}"}


# --- tests ----------------------------------------------------------------


def test_prescription_default_request_type(client, db_session):
    """A create call with no ``request_type`` field persists as prescription."""
    phone = "0990008001"
    patient, h = _create_patient_and_login(client, db_session, phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"]},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["request_type"] == "prescription"
    # The DB row also reflects the default. Use the repo helper to coerce
    # the string id (some SQLAlchemy versions require a real UUID).
    from app.repositories.medication_request_repository import (
        MedicationRequestRepository,
    )
    row = MedicationRequestRepository(db_session).get_by_id(body["id"])
    assert row is not None
    assert row.request_type == "prescription"


def test_prescription_explicit_request_type(client, db_session):
    """Sending ``request_type=prescription`` explicitly is a no-op."""
    phone = "0990008002"
    patient, h = _create_patient_and_login(client, db_session, phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "prescription"},
    )
    assert r.status_code == 201, r.text
    assert r.json()["request_type"] == "prescription"


def test_router_rejects_invalid_request_type(client, db_session):
    """A bogus value returns 422 before any file is written."""
    phone = "0990008003"
    patient, h = _create_patient_and_login(client, db_session, phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "bogus"},
    )
    assert r.status_code == 422, r.text
    # The service-level check also rejects (defence in depth).
    from app.services.medication_request_service import MedicationRequestService
    from app.models.user import User
    user = db_session.query(User).filter_by(id=patient.id).one()
    with pytest.raises(Exception):
        MedicationRequestService(db_session).create_request(
            patient=user,
            image=mock.MagicMock(),
            wilaya_codes=["19"],
            request_type="bogus",  # type: ignore[arg-type]
        )


def test_medication_create_accepted_when_provider_returns_true(
    client, db_session, monkeypatch
):
    """Provider returns True → 201 with request_type='medication'."""
    from app.services import medication_request_service as svc
    from unittest import mock

    phone = "0990008010"
    patient, h = _create_patient_and_login(client, db_session, phone)
    # Inject a fake provider that always says yes. We mock the bound
    # name in the service module (it's imported with an alias, so the
    # global module-level name is irrelevant).
    fake = mock.MagicMock()
    fake.validate.return_value = True
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["request_type"] == "medication"


def test_medication_create_accepted_when_ai_disabled(
    client, db_session
):
    """AI_PROVIDER empty → provider is None → request is created without AI."""
    phone = "0990008013"
    patient, h = _create_patient_and_login(client, db_session, phone)
    # Conftest forces AI_PROVIDER="" so the provider is None and the
    # medication request is accepted without an AI check.
    from app.services.medication_validation import get_provider
    assert get_provider() is None
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["request_type"] == "medication"


def test_medication_create_rejected_when_provider_returns_false(
    client, db_session, monkeypatch
):
    """Provider returns False → 422 with a friendly message; no row in DB."""
    from app.services import medication_request_service as svc

    phone = "0990008011"
    patient, h = _create_patient_and_login(client, db_session, phone)
    # Mock the provider factory to return a stub that always says no.
    # Patch the bound name in the service module (it's imported with an
    # alias, so the global module-level name is irrelevant).
    fake = mock.MagicMock()
    fake.validate.return_value = False
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 422, r.text
    assert "doesn't look like a medication" in r.json()["detail"]
    # No row was created.
    from app.models.medication_request import MedicationRequest
    rows = db_session.query(MedicationRequest).all()
    assert rows == []


def test_medication_create_surfaces_provider_timeout_as_503(
    client, db_session, monkeypatch
):
    """Provider raises MedicationValidationError → 503; no row in DB."""
    from app.services import medication_request_service as svc
    from app.services.medication_validation import MedicationValidationError

    phone = "0990008012"
    patient, h = _create_patient_and_login(client, db_session, phone)
    fake = mock.MagicMock()
    fake.validate.side_effect = MedicationValidationError("timeout")
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 503, r.text
    assert "try again" in r.json()["detail"].lower()
    from app.models.medication_request import MedicationRequest
    assert db_session.query(MedicationRequest).all() == []


def test_provider_factory_returns_none_when_env_unset():
    """Empty AI_PROVIDER → no provider, no API call."""
    from app.services.medication_validation import get_provider

    # Conftest forces AI_PROVIDER to empty.
    assert get_provider() is None


def test_provider_factory_returns_none_when_key_missing(monkeypatch):
    """Provider configured but no API key → no provider, warning logged."""
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import get_provider

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "gemini")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "")
    # get_provider is imported into the module's namespace; patch there too.
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    assert get_provider() is None


def test_provider_factory_returns_gemini_with_model(monkeypatch):
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import (
        _GeminiProvider,
        get_provider,
    )

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "gemini")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "fake-key")
    monkeypatch.setattr(_config.settings, "AI_MODEL", "gemini-test")
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    provider = get_provider()
    assert isinstance(provider, _GeminiProvider)
    assert provider._model == "gemini-test"


def test_provider_factory_returns_openrouter_with_default_model(monkeypatch):
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import (
        _OpenRouterProvider,
        get_provider,
    )

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "openrouter")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "fake-key")
    # AI_MODEL left empty → default for openrouter
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    provider = get_provider()
    assert isinstance(provider, _OpenRouterProvider)
    assert provider._model == "google/gemini-2.0-flash-001"


def test_provider_factory_returns_nvidia_with_default_model(monkeypatch):
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import (
        _NvidiaProvider,
        get_provider,
    )

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "nvidia")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "nvapi-fake")
    # AI_MODEL left empty → default for nvidia
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    provider = get_provider()
    assert isinstance(provider, _NvidiaProvider)
    assert provider._model == "minimaxai/minimax-m3"


def test_provider_factory_nvidia_respects_explicit_model(monkeypatch):
    """Setting AI_MODEL should override the default minimaxai/minimax-m3."""
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import get_provider

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "nvidia")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "nvapi-fake")
    monkeypatch.setattr(_config.settings, "AI_MODEL", "meta/llama-3.2-90b-vision-instruct")
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    provider = get_provider()
    assert provider._model == "meta/llama-3.2-90b-vision-instruct"


def test_nvidia_provider_endpoint_constant():
    """The NVIDIA provider targets integrate.api.nvidia.com, NOT OpenRouter."""
    from app.services.medication_validation import _NvidiaProvider

    assert _NvidiaProvider._ENDPOINT == (
        "https://integrate.api.nvidia.com/v1/chat/completions"
    )
    assert _NvidiaProvider._DISPLAY_NAME == "NVIDIA"


def test_provider_factory_returns_ollama_with_default_model(monkeypatch):
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import (
        _OllamaProvider,
        get_provider,
    )

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "ollama")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "ollama-fake-key")
    # AI_MODEL left empty → default for ollama
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    provider = get_provider()
    assert isinstance(provider, _OllamaProvider)
    assert provider._model == "minimax-m3"


def test_provider_factory_ollama_respects_explicit_model(monkeypatch):
    """Setting AI_MODEL should override the default minimax-m3."""
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import get_provider

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "ollama")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "ollama-fake-key")
    monkeypatch.setattr(_config.settings, "AI_MODEL", "qwen3.5:122b")
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    provider = get_provider()
    assert provider._model == "qwen3.5:122b"


def test_ollama_provider_endpoint_constant():
    """The Ollama provider targets ollama.com/api/chat, the native /api/chat endpoint."""
    from app.services.medication_validation import _OllamaProvider

    assert _OllamaProvider._ENDPOINT == "https://ollama.com/api/chat"
    assert _OllamaProvider._DISPLAY_NAME == "Ollama"


def test_ollama_provider_build_body_uses_native_chat_shape(
    monkeypatch, tmp_path
):
    """_OllamaProvider sends the native Ollama /api/chat body shape:
    {model, messages: [{role, content, images: [base64]}], stream: false}.

    This is NOT the OpenAI chat completions shape — it uses a message-level
    ``images`` array rather than ``image_url`` in content blocks.
    """
    from app.core.ai_key_pool import KeyPool
    from app.services.medication_validation import _OllamaProvider

    img = tmp_path / "rx.jpg"
    img.write_bytes(b"\xff\xd8\xff\xe0fake-jpeg-bytes")

    class _FakeStorage:
        def exists(self, path):
            return True

        def absolute_path(self, path):
            return str(img)

    import app.core.storage as storage_mod

    monkeypatch.setattr(storage_mod, "get_storage", lambda: _FakeStorage())

    provider = _OllamaProvider(KeyPool(["ollama-key"]), "minimax-m3")
    body = provider._build_body("medication_requests/abc.jpg")

    # Model name is passed as-is (no namespace prefix like "models/").
    assert body["model"] == "minimax-m3"
    # stream is always false for non-streaming validation.
    assert body["stream"] is False
    # Messages array with one user message.
    assert isinstance(body["messages"], list)
    assert len(body["messages"]) == 1
    msg = body["messages"][0]
    assert msg["role"] == "user"
    assert msg["content"]  # The prompt text
    # Images are passed as a per-message array of base64 strings.
    assert isinstance(msg["images"], list)
    assert len(msg["images"]) == 1
    assert isinstance(msg["images"][0], str)
    assert msg["images"][0]  # non-empty base64


def test_ollama_provider_rotates_keys_in_order(monkeypatch, tmp_path):
    """_OllamaProvider picks the next key per validate() call.

    Three keys in the pool -> Authorization headers cycle k1, k2, k3,
    k1 across four sequential calls (strict round-robin).
    """
    from app.core.ai_key_pool import KeyPool
    from app.services.medication_validation import _OllamaProvider

    img = tmp_path / "rx.jpg"
    img.write_bytes(b"\xff\xd8\xff\xe0fake-jpeg-bytes")

    class _FakeStorage:
        def exists(self, path):
            return True

        def absolute_path(self, path):
            return str(img)

    import app.core.storage as storage_mod

    monkeypatch.setattr(storage_mod, "get_storage", lambda: _FakeStorage())

    auth_headers = []

    class _FakeResp:
        status_code = 200
        text = '{"message": {"content": "YES"}, "done": true}'

    def _fake_post(url, headers, json, timeout):
        auth_headers.append(headers["Authorization"])
        return _FakeResp()

    monkeypatch.setattr(
        "app.services.medication_validation.httpx.post", _fake_post
    )

    provider = _OllamaProvider(KeyPool(["k1", "k2", "k3"]), "minimax-m3")
    for _ in range(4):
        assert provider.validate("medication_requests/abc.jpg") is True

    assert auth_headers == [
        "Bearer k1",
        "Bearer k2",
        "Bearer k3",
        "Bearer k1",
    ]


def test_provider_factory_ollama_uses_numbered_key_pool(monkeypatch):
    """AI_API_KEY_1..N (when set) wins over the legacy single AI_API_KEY."""
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import _OllamaProvider, get_provider

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "ollama")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "")
    monkeypatch.setenv("AI_API_KEY_1", "numbered-1")
    monkeypatch.setenv("AI_API_KEY_2", "numbered-2")
    monkeypatch.setenv("AI_API_KEY_3", "numbered-3")
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)

    provider = get_provider()
    assert isinstance(provider, _OllamaProvider)
    pool = provider._key_pool
    assert [pool.next_key() for _ in range(5)] == [
        "numbered-1",
        "numbered-2",
        "numbered-3",
        "numbered-1",
        "numbered-2",
    ]


def test_provider_factory_ollama_falls_back_to_single_key(monkeypatch):
    """No numbered keys -> legacy AI_API_KEY is the single pool member."""
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import _OllamaProvider, get_provider

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "ollama")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "legacy-key")
    # No AI_API_KEY_n in the environment.
    for i in (1, 2, 3):
        monkeypatch.delenv(f"AI_API_KEY_{i}", raising=False)
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)

    provider = get_provider()
    assert isinstance(provider, _OllamaProvider)
    pool = provider._key_pool
    assert [pool.next_key() for _ in range(3)] == [
        "legacy-key",
        "legacy-key",
        "legacy-key",
    ]


def test_provider_factory_ollama_returns_none_when_no_key_at_all(monkeypatch):
    """AI_PROVIDER=ollama with neither AI_API_KEY nor AI_API_KEY_n -> None."""
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import get_provider

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "ollama")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "")
    for i in (1, 2, 3):
        monkeypatch.delenv(f"AI_API_KEY_{i}", raising=False)
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    assert get_provider() is None


def test_openai_compatible_base_uses_bearer_auth(monkeypatch, tmp_path):
    """Pins the wire contract: any subclass of _OpenAICompatibleProvider
    sends the OpenAI chat completions shape with a Bearer auth header."""
    from app.services.medication_validation import _OpenAICompatibleProvider

    captured = {}

    class _FakeResp:
        status_code = 200
        text = (
            '{"choices":[{"message":{"content":"YES"}}]}'
        )

        def json(self):
            return json.loads(self.text)

    def _fake_post(url, headers, json, timeout):
        captured.update({"url": url, "headers": headers, "body": json, "timeout": timeout})
        return _FakeResp()

    class _ProbeProvider(_OpenAICompatibleProvider):
        _ENDPOINT = "https://probe.example/v1/chat/completions"
        _DISPLAY_NAME = "Probe"

    monkeypatch.setattr(
        "app.services.medication_validation.httpx.post", _fake_post
    )

    img = tmp_path / "rx.jpg"
    img.write_bytes(b"\xff\xd8\xff\xe0fake-jpeg")
    import app.core.storage as storage_mod

    class _FakeStorage:
        def exists(self, path):
            return True

        def absolute_path(self, path):
            return str(img)

    monkeypatch.setattr(storage_mod, "get_storage", lambda: _FakeStorage())

    provider = _ProbeProvider(api_key="secret-token", model="probe-model")
    assert provider.validate("medication_requests/abc.jpg") is True

    assert captured["url"] == "https://probe.example/v1/chat/completions"
    # Bearer auth, not X-goog-api-key
    assert captured["headers"]["Authorization"] == "Bearer secret-token"
    # OpenAI chat completions body shape
    assert captured["body"]["model"] == "probe-model"
    assert captured["body"]["messages"][0]["role"] == "user"
    content = captured["body"]["messages"][0]["content"]
    from app.services.medication_validation import _build_prompt
    assert content[0] == {
        "type": "text",
        "text": _build_prompt(),
    }
    assert content[1]["type"] == "image_url"
    assert content[1]["image_url"]["url"].startswith("data:image/jpeg;base64,")


def test_provider_factory_returns_none_for_unknown_provider(monkeypatch):
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import get_provider

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "nonsense")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "k")
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    assert get_provider() is None


def test_parse_yes_no_handles_common_shapes():
    from app.services.medication_validation import _parse_yes_no
    assert _parse_yes_no("YES") is True
    assert _parse_yes_no("yes") is True
    assert _parse_yes_no("Yes.") is True
    assert _parse_yes_no('"YES"') is True
    assert _parse_yes_no("NO") is False
    assert _parse_yes_no("no.") is False
    assert _parse_yes_no("") is False
    assert _parse_yes_no("Maybe") is False


def test_extract_interaction_text_finds_model_output():
    """The new Gemini 3.x interactions endpoint returns steps[]; we must
    walk to the model_output step's text content block."""
    from app.services.medication_validation import _extract_interaction_text

    raw = (
        '{"steps":['
        '{"type":"thought","signature":"abc"},'
        '{"type":"model_output","content":[{"type":"text","text":"YES"}]}'
        "]}"
    )
    assert _extract_interaction_text(raw) == "YES"


def test_extract_interaction_text_prefers_last_model_output():
    """When multiple model_output steps exist, the LAST one wins
    (it's the final answer after any refinements)."""
    from app.services.medication_validation import _extract_interaction_text

    raw = (
        '{"steps":['
        '{"type":"model_output","content":[{"type":"text","text":"NO"}]},'
        '{"type":"model_output","content":[{"type":"text","text":"YES"}]}'
        "]}"
    )
    assert _extract_interaction_text(raw) == "YES"


def test_extract_interaction_text_falls_back_to_raw_on_non_json():
    """A non-JSON body (e.g. plain text error from a proxy) must NOT crash
    the parser; fall back to scanning the raw string."""
    from app.services.medication_validation import _extract_interaction_text

    assert _extract_interaction_text("YES") == "YES"
    assert _extract_interaction_text("not even json") == "not even json"


def test_extract_interaction_text_falls_back_when_no_model_output():
    """If the response is JSON but has no model_output step, fall back to
    raw scanning so _parse_yes_no still gets a chance."""
    from app.services.medication_validation import _extract_interaction_text

    raw = '{"steps":[{"type":"thought","signature":"x"}]}'
    # No model_output → returns the raw JSON string; _parse_yes_no will scan it.
    assert _extract_interaction_text(raw) == raw


def test_gemini_provider_build_body_uses_interactions_shape(monkeypatch, tmp_path):
    """_GeminiProvider now sends the new interactions-API body shape:
    {model, input:[{type:text,...},{type:image,data,mime_type}]}.

    Pins the wire contract so a future refactor can't silently revert to
    the legacy generateContent shape (which 503s on Gemini 3.x models).
    """
    from app.services.medication_validation import _GeminiProvider

    # Fake image on disk.
    img = tmp_path / "rx.jpg"
    img.write_bytes(b"\xff\xd8\xff\xe0fake-jpeg-bytes")

    # Stub the Storage abstraction so the provider reads our fake file.
    # Note: get_storage is imported lazily inside _build_body against
    # app.core.storage, so the patch must target that module.
    class _FakeStorage:
        def exists(self, path):
            return True

        def absolute_path(self, path):
            return str(img)

    import app.core.storage as storage_mod

    monkeypatch.setattr(storage_mod, "get_storage", lambda: _FakeStorage())

    provider = _GeminiProvider(api_key="fake", model="gemini-3.5-flash")
    body = provider._build_body("medication_requests/abc.jpg")

    # Model is namespaced under "models/".
    assert body["model"] == "models/gemini-3.5-flash"
    # Input is a flat list of typed Content blocks.
    assert isinstance(body["input"], list)
    from app.services.medication_validation import _build_prompt

    assert body["input"][0] == {
        "type": "text",
        "text": _build_prompt(),
    }
    assert body["input"][1]["type"] == "image"
    assert body["input"][1]["mime_type"] == "image/jpeg"
    assert body["input"][1]["data"]  # non-empty base64 string


def test_gemini_provider_model_name_passthrough_when_already_namespaced(
    monkeypatch, tmp_path
):
    """If AI_MODEL is already 'models/gemini-3.5-flash', we don't double-prefix."""
    from app.services.medication_validation import _GeminiProvider

    img = tmp_path / "rx.jpg"
    img.write_bytes(b"\xff\xd8\xff\xe0fake")

    class _FakeStorage:
        def exists(self, path):
            return True

        def absolute_path(self, path):
            return str(img)

    import app.core.storage as storage_mod

    monkeypatch.setattr(storage_mod, "get_storage", lambda: _FakeStorage())
    provider = _GeminiProvider(api_key="fake", model="models/gemini-3.5-flash")
    body = provider._build_body("x.jpg")
    assert body["model"] == "models/gemini-3.5-flash"


def test_gemini_provider_endpoint_constant():
    """The Gemini provider now targets the interactions endpoint, not the
    legacy models/{model}:generateContent. This is the canonical shape for
    Gemini 3.x models."""
    from app.services.medication_validation import _GeminiProvider

    assert _GeminiProvider._ENDPOINT == (
        "https://generativelanguage.googleapis.com/v1beta/interactions"
    )


def test_search_requests_filters_by_request_type(client, db_session):
    """Pharm /requests/search with request_type=medication returns only meds."""
    from app.models.pharmacist_profile import PharmacistProfile
    from app.models.user import User

    # Create patient
    from app.core.security import hash_password

    p = User(
        name="P",
        phone="0990008020",
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(p)
    db_session.commit()
    db_session.refresh(p)
    hp = (
        __import__("fastapi.testclient", fromlist=["TestClient"])
        .TestClient(__import__("app.main", fromlist=["app"]).app)
        .post("/auth/login", json={"phone": "0990008020", "password": "SuperSecret1"})
    )
    assert hp.status_code == 200
    hp = {"Authorization": f"Bearer {hp.json()['access_token']}"}

    # One prescription, one medication
    r1 = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "prescription"},
    )
    assert r1.status_code == 201, r1.text
    r2 = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r2.status_code == 201, r2.text

    # Approved pharmacist
    ph = User(
        name="Ph",
        phone="0990008021",
        password_hash=hash_password("SuperSecret1"),
        role="pharmacist",
        status="approved",
        token_version=0,
    )
    db_session.add(ph)
    db_session.commit()
    db_session.refresh(ph)
    db_session.add(
        PharmacistProfile(
            user_id=ph.id,
            pharmacy_name="P",
            pharmacy_address="A",
            wilaya_codes=",19,",
            proof_document_path="proof/test.png",
        )
    )
    db_session.commit()
    hph = (
        __import__("fastapi.testclient", fromlist=["TestClient"])
        .TestClient(__import__("app.main", fromlist=["app"]).app)
        .post("/auth/login", json={"phone": "0990008021", "password": "SuperSecret1"})
    )
    assert hph.status_code == 200
    hph = {"Authorization": f"Bearer {hph.json()['access_token']}"}

    # No filter → both
    r_all = client.get("/requests/search", headers=hph)
    assert r_all.status_code == 200, r_all.text
    assert len(r_all.json()) == 2
    types = sorted(item["request_type"] for item in r_all.json())
    assert types == ["medication", "prescription"]

    # medication only
    r_med = client.get(
        "/requests/search", headers=hph, params={"request_type": "medication"}
    )
    assert r_med.status_code == 200, r_med.text
    assert len(r_med.json()) == 1
    assert r_med.json()[0]["request_type"] == "medication"

    # prescription only
    r_pre = client.get(
        "/requests/search", headers=hph, params={"request_type": "prescription"}
    )
    assert r_pre.status_code == 200, r_pre.text
    assert len(r_pre.json()) == 1
    assert r_pre.json()[0]["request_type"] == "prescription"

    # invalid value → 400
    r_bad = client.get(
        "/requests/search", headers=hph, params={"request_type": "bogus"}
    )
    assert r_bad.status_code == 400, r_bad.text


# --- Prompt categories (Phase F10 extension) --------------------------------


def test_default_prompt_lists_categories(monkeypatch):
    """Default MEDICATION_PROMPT_CATEGORIES produces a pharmacy-product prompt."""
    from app.services.medication_validation import _build_prompt, _PROMPT_CACHE
    monkeypatch.setattr("app.services.medication_validation._PROMPT_CACHE", None)
    prompt = _build_prompt()
    assert "medical equipment" in prompt
    assert "cosmetics" in prompt
    assert "baby milk" in prompt
    assert "baby cereal" in prompt
    assert "baby diapers" in prompt
    assert "baby articles" in prompt
    assert "Pharmacy products include:" in prompt
    assert "YES or NO" in prompt


def test_empty_categories_falls_back_to_legacy_wording(monkeypatch):
    """Empty MEDICATION_PROMPT_CATEGORIES preserves the original medication-only prompt."""
    from app.core import config as _config
    from app.services.medication_validation import _build_prompt, _PROMPT_CACHE
    monkeypatch.setattr("app.services.medication_validation._PROMPT_CACHE", None)
    monkeypatch.setattr(_config.settings, "MEDICATION_PROMPT_CATEGORIES", "")
    prompt = _build_prompt()
    assert "medication box" in prompt
    assert "blister pack" in prompt
    assert "medication product" in prompt
    assert "Pharmacy products include" not in prompt


def test_single_category_uses_singular_grammar(monkeypatch):
    """A single category produces a clean prompt without 'or' joining."""
    from app.core import config as _config
    from app.services.medication_validation import _build_prompt, _PROMPT_CACHE
    monkeypatch.setattr("app.services.medication_validation._PROMPT_CACHE", None)
    monkeypatch.setattr(_config.settings, "MEDICATION_PROMPT_CATEGORIES", "omega-3 pills")
    prompt = _build_prompt()
    assert "omega-3 pills" in prompt
    assert "Pharmacy products include: omega-3 pills." in prompt


def test_two_categories_use_or(monkeypatch):
    """Two categories are joined with 'or', not commas."""
    from app.core import config as _config
    from app.services.medication_validation import _build_prompt, _PROMPT_CACHE
    monkeypatch.setattr("app.services.medication_validation._PROMPT_CACHE", None)
    monkeypatch.setattr(_config.settings, "MEDICATION_PROMPT_CATEGORIES", "a, b")
    prompt = _build_prompt()
    assert "Pharmacy products include: a, or b." in prompt


def test_blank_whitespace_categories_falls_back(monkeypatch):
    """Whitespace-only categories produce the same legacy prompt."""
    from app.core import config as _config
    from app.services.medication_validation import _build_prompt, _PROMPT_CACHE
    monkeypatch.setattr("app.services.medication_validation._PROMPT_CACHE", None)
    monkeypatch.setattr(_config.settings, "MEDICATION_PROMPT_CATEGORIES", "  ,  ,  ")
    prompt = _build_prompt()
    assert "medication product" in prompt
    assert "Pharmacy products include" not in prompt


def test_prompt_cache_returns_same_string(monkeypatch):
    """Subsequent calls return the cached prompt without re-reading settings."""
    from app.services.medication_validation import _build_prompt, _PROMPT_CACHE
    monkeypatch.setattr("app.services.medication_validation._PROMPT_CACHE", None)
    first = _build_prompt()
    second = _build_prompt()
    assert first is second


def test_prompt_response_shape_unchanged(monkeypatch):
    """The new prompt still produces YES/NO responses parsed identically."""
    from app.services.medication_validation import _parse_yes_no, _build_prompt

    # The prompt always ends with "YES or NO" — this is invariant.
    prompt = _build_prompt()
    assert "YES" in prompt and "NO" in prompt
    # _parse_yes_no works the same way regardless of prompt wording.
    assert _parse_yes_no("YES") is True
    assert _parse_yes_no("NO") is False


def test_prompt_injected_into_all_providers(monkeypatch, tmp_path):
    """Every provider's _build_body uses _build_prompt(), not a hardcoded string."""
    from app.core import config as _config
    from app.services.medication_validation import (
        _GeminiProvider,
        _OllamaProvider,
        _OpenAICompatibleProvider,
        _build_prompt,
        _PROMPT_CACHE,
    )

    from app.core.ai_key_pool import KeyPool

    monkeypatch.setattr("app.services.medication_validation._PROMPT_CACHE", None)
    monkeypatch.setattr(_config.settings, "MEDICATION_PROMPT_CATEGORIES", "test-cat")

    img = tmp_path / "rx.jpg"
    img.write_bytes(b"\xff\xd8\xff\xe0fake")

    class _FakeStorage:
        def exists(self, path):
            return True

        def absolute_path(self, path):
            return str(img)

    import app.core.storage as storage_mod
    monkeypatch.setattr(storage_mod, "get_storage", lambda: _FakeStorage())

    expected_text = _build_prompt()

    # Gemini
    gemini = _GeminiProvider(api_key="k", model="m")
    gemini_body = gemini._build_body("rx.jpg")
    assert gemini_body["input"][0]["text"] == expected_text

    # Ollama (native /api/chat shape)
    ollama = _OllamaProvider(KeyPool(["k"]), "m")
    ollama_body = ollama._build_body("rx.jpg")
    assert ollama_body["messages"][0]["content"] == expected_text

    # OpenAI-compatible
    class _Probe(_OpenAICompatibleProvider):
        _ENDPOINT = "https://probe.example"
        _DISPLAY_NAME = "Probe"

    probe = _Probe(api_key="k", model="m")
    probe_body = probe._build_body("rx.jpg")
    assert probe_body["messages"][0]["content"][0]["text"] == expected_text


def test_prescription_regression_flow_unchanged(client, db_session):
    """The existing prescription create flow is not affected.

    Same response shape (now including the new ``request_type`` field),
    same default status, same notifications fan-out, same wilaya
    filter, same image path. The only difference: the response carries
    ``"request_type": "prescription"`` explicitly.
    """
    from app.core.security import hash_password
    from app.models.pharmacist_profile import PharmacistProfile
    from app.models.user import User

    p = User(
        name="P",
        phone="0990008030",
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(p)
    db_session.commit()
    db_session.refresh(p)
    hp = (
        __import__("fastapi.testclient", fromlist=["TestClient"])
        .TestClient(__import__("app.main", fromlist=["app"]).app)
        .post("/auth/login", json={"phone": "0990008030", "password": "SuperSecret1"})
    )
    hp = {"Authorization": f"Bearer {hp.json()['access_token']}"}

    r = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"wilaya_codes": ["19"], "description": "old behaviour"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    # The new field is "prescription" and nothing else changed.
    assert body["request_type"] == "prescription"
    assert body["status"] == "active"
    assert body["description"] == "old behaviour"
    assert body["wilaya_codes"] == ["19"]
    # No image_path leakage in patient DTO.
    assert "image_path" in body  # patient DTO does include it
    assert body["image_path"]  # and it's set
