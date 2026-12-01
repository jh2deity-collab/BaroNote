"""Phone pairing, authenticated recording upload and automatic background processing (no network)."""

import json
import uuid

import pytest

from app.config import get_settings
from app.services import analysis as analysis_service
from app.services import mobile_ingest
from tests.fakes import FILE_TURNS, fake_analysis


def _pair(client, name="테스트폰"):
    code = client.post("/api/devices/pairing-codes").json()["code"]
    resp = client.post("/api/devices/claim", json={"code": code, "name": name})
    assert resp.status_code == 200, resp.text
    return resp.json()["token"], resp.json()["device"]["id"]


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def fake_analyze(monkeypatch):
    async def _analyze(utterances, reference, participants):
        return fake_analysis("모바일 회의")

    monkeypatch.setattr(analysis_service, "analyze_transcript", _analyze)


@pytest.fixture
def fake_file_transcription(monkeypatch):
    async def _transcribe(content, filename):
        return list(FILE_TURNS)

    monkeypatch.setattr(mobile_ingest, "transcribe_file", _transcribe)


def _upload(client, token, ref=None, transcript=None, filename="recording.webm", content=b"\x1aE\xdf\xa3" + b"0" * 128):
    data = {
        "client_ref": ref or uuid.uuid4().hex,
        "title": "이동 중 메모",
        "duration_sec": "42.5",
        "recorded_at": "2026-12-01T09:30:00Z",
    }
    if transcript is not None:
        data["transcript"] = json.dumps(transcript)
    return client.post(
        "/api/devices/recordings",
        headers=_auth(token),
        data=data,
        files={"file": (filename, content, "audio/webm")},
    )


# --------------------------------------------------------------------------- #
# Pairing
# --------------------------------------------------------------------------- #
def test_pairing_exchanges_code_for_token_once(client):
    code = client.post("/api/devices/pairing-codes").json()["code"]
    assert len(code) == 6 and code.isdigit()
    first = client.post("/api/devices/claim", json={"code": code, "name": "폰 A"})
    assert first.status_code == 200
    assert first.json()["device"]["name"] == "폰 A"
    again = client.post("/api/devices/claim", json={"code": code, "name": "폰 B"})
    assert again.status_code == 404  # single use


def test_wrong_code_is_rejected_and_locks_after_attempts(client):
    code = client.post("/api/devices/pairing-codes").json()["code"]
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(4):
        assert client.post("/api/devices/claim", json={"code": wrong, "name": "x"}).status_code == 400
    # The fifth wrong attempt locks the code, so even the right one no longer works.
    assert client.post("/api/devices/claim", json={"code": wrong, "name": "x"}).status_code == 400
    assert client.post("/api/devices/claim", json={"code": code, "name": "x"}).status_code == 404


def test_malformed_code_is_validation_error(client):
    assert client.post("/api/devices/claim", json={"code": "12ab", "name": "x"}).status_code == 422


def test_token_authenticates_and_unpair_revokes(client):
    token, device_id = _pair(client, "해지 테스트")
    assert client.get("/api/devices/me", headers=_auth(token)).json()["name"] == "해지 테스트"
    assert client.get("/api/devices/me").status_code == 401
    assert client.get("/api/devices/me", headers=_auth("bogus")).status_code == 401
    assert client.delete(f"/api/devices/{device_id}").status_code == 204
    assert client.get("/api/devices/me", headers=_auth(token)).status_code == 401


def test_network_lists_addresses(client):
    body = client.get("/api/network").json()
    assert isinstance(body["addresses"], list)
    assert all(not a.startswith("127.") for a in body["addresses"])


# --------------------------------------------------------------------------- #
# Upload and automatic processing
# --------------------------------------------------------------------------- #
def test_upload_requires_device_token(client):
    resp = client.post(
        "/api/devices/recordings",
        data={"client_ref": uuid.uuid4().hex},
        files={"file": ("a.webm", b"x" * 64, "audio/webm")},
    )
    assert resp.status_code == 401


def test_phone_transcript_is_analysed_automatically(client, fake_analyze):
    token, _ = _pair(client)
    transcript = [
        {"speaker_name": "나", "start_sec": 0, "end_sec": 3, "text": "견적 단가 조정 가능할까요?"},
        {"speaker_name": "나", "start_sec": 3, "end_sec": 6, "text": "좋습니다. 견적서는 오늘 중으로 메일로 보내 드리겠습니다."},
    ]
    resp = _upload(client, token, transcript=transcript)
    assert resp.status_code == 202
    session_id = resp.json()["id"]

    # Background processing runs before the test client returns, so the result is already stored.
    detail = client.get(f"/api/sessions/{session_id}").json()
    assert detail["source"] == "mobile"
    assert detail["status"] == "ready"
    assert detail["title"] == "모바일 회의"
    assert len(detail["segments"]) == 2
    assert detail["action_items"], "analysis suggestions should be created"
    assert detail["created_at"].startswith("2026-12-01T09:30")
    client.delete(f"/api/sessions/{session_id}")


def test_upload_is_idempotent_per_client_ref(client, fake_analyze):
    token, _ = _pair(client)
    ref = uuid.uuid4().hex
    first = _upload(client, token, ref=ref, transcript=[{"speaker_name": "나", "text": "안녕하세요"}]).json()
    second = _upload(client, token, ref=ref, transcript=[{"speaker_name": "나", "text": "안녕하세요"}]).json()
    assert second["duplicate"] is True
    assert second["id"] == first["id"]
    client.delete(f"/api/sessions/{first['id']}")


def test_audio_only_upload_is_transcribed_when_deepgram_is_configured(client, fake_analyze, fake_file_transcription):
    token, _ = _pair(client)
    session_id = _upload(client, token).json()["id"]
    detail = client.get(f"/api/sessions/{session_id}").json()
    assert detail["status"] == "ready"
    assert [s["speaker_label"] for s in detail["segments"]] == ["Speaker A", "Speaker B", "Speaker A"]
    client.delete(f"/api/sessions/{session_id}")


def test_audio_only_upload_waits_when_no_speech_key(client, monkeypatch, fake_analyze):
    monkeypatch.setattr(get_settings(), "deepgram_api_key", None)
    token, _ = _pair(client)
    session_id = _upload(client, token).json()["id"]
    detail = client.get(f"/api/sessions/{session_id}").json()
    assert detail["status"] == "awaiting_transcription"
    assert detail["segments"] == []

    # Transcribing it later is refused until the key exists.
    assert client.post(f"/api/sessions/{session_id}/transcribe").status_code == 503

    monkeypatch.setattr(get_settings(), "deepgram_api_key", "test-deepgram-key")
    monkeypatch.setattr(mobile_ingest, "transcribe_file", _fake_turns)
    assert client.post(f"/api/sessions/{session_id}/transcribe").status_code == 202
    assert client.get(f"/api/sessions/{session_id}").json()["status"] == "ready"
    client.delete(f"/api/sessions/{session_id}")


async def _fake_turns(content, filename):
    return list(FILE_TURNS)


def test_provider_failure_marks_session_error_not_stuck(client, monkeypatch):
    from app.errors import ProviderError

    async def _boom(content, filename):
        raise ProviderError("Deepgram 응답 오류")

    monkeypatch.setattr(mobile_ingest, "transcribe_file", _boom)
    token, _ = _pair(client)
    session_id = _upload(client, token).json()["id"]
    detail = client.get(f"/api/sessions/{session_id}").json()
    assert detail["status"] == "error"
    assert "Deepgram" in detail["summary"]["error"]
    client.delete(f"/api/sessions/{session_id}")


def test_rejects_unsupported_format_and_bad_transcript(client):
    token, _ = _pair(client)
    bad_type = _upload(client, token, filename="memo.txt")
    assert bad_type.status_code == 400
    bad_json = client.post(
        "/api/devices/recordings",
        headers=_auth(token),
        data={"client_ref": uuid.uuid4().hex, "transcript": "not json"},
        files={"file": ("a.webm", b"x" * 64, "audio/webm")},
    )
    assert bad_json.status_code == 400
