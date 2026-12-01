"""API tests for the real-time pipeline, with Deepgram and OpenAI replaced by fakes (no network)."""

import json
from datetime import datetime

import pytest

from app.config import get_settings
from app.services import analysis as analysis_service
from app.routers import live as live_router
from app.routers import sessions as sessions_router
from tests.fakes import FILE_TURNS, LIVE_RESULTS, fake_analysis, fake_live_stream


def _new_session(client, title: str, participants=None) -> dict:
    return client.post(
        "/api/sessions", json={"title": title, "participants": participants or [], "source": "live"}
    ).json()


def _run_live(client, session_id: str, sample_rate: int = 48000) -> list[dict]:
    """Drive the WebSocket like the browser does and return every server message until 'closed'."""
    messages = []
    with client.websocket_connect(f"/ws/live/{session_id}") as ws:
        ws.send_json({"type": "start", "sample_rate": sample_rate})
        assert ws.receive_json()["type"] == "ready"
        ws.send_bytes(b"\x00\x01" * 1600)
        ws.send_json({"type": "stop"})
        while True:
            msg = ws.receive_json()
            messages.append(msg)
            if msg["type"] in ("closed", "error"):
                break
    return messages


@pytest.fixture
def fake_deepgram_live(monkeypatch):
    captured: dict = {}
    monkeypatch.setattr(live_router, "open_live_stream", fake_live_stream(LIVE_RESULTS, captured))
    return captured


@pytest.fixture
def fake_deepgram_file(monkeypatch):
    async def _transcribe(_content: bytes, _filename: str):
        return list(FILE_TURNS)

    monkeypatch.setattr(sessions_router, "transcribe_file", _transcribe)


@pytest.fixture
def fake_openai(monkeypatch):
    captured: dict = {}

    async def _analyze(utterances, reference, participants):
        captured["utterances"] = utterances
        captured["reference"] = reference
        return fake_analysis()

    monkeypatch.setattr(analysis_service, "analyze_transcript", _analyze)
    return captured


# --------------------------------------------------------------------------- #
# Configuration and health
# --------------------------------------------------------------------------- #
def test_health_reports_cloud_mode_when_both_keys_present(client):
    body = client.get("/api/health").json()
    assert body["mode"] == "cloud"
    assert body["live_engine"] == "deepgram" and body["analysis_engine"] == "openai"
    assert body["file_transcription"] is True


def test_health_reports_hybrid_mode_without_deepgram(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "deepgram_api_key", None)
    body = client.get("/api/health").json()
    assert body["mode"] == "hybrid"
    assert body["live_engine"] == "browser"
    assert body["file_transcription"] is False


def test_health_reports_offline_mode_without_any_key(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "deepgram_api_key", None)
    monkeypatch.setattr(get_settings(), "openai_api_key", None)
    body = client.get("/api/health").json()
    assert body["mode"] == "offline"
    assert body["analysis_engine"] == "local-rules"


def test_request_headers_are_attached(client):
    resp = client.get("/api/health")
    assert resp.headers["x-request-id"]
    assert resp.headers["server-timing"].startswith("app;dur=")


def test_no_demo_data_is_seeded(client):
    assert all(s["source"] != "seed" for s in client.get("/api/sessions").json())


# --------------------------------------------------------------------------- #
# Real-time WebSocket pipeline
# --------------------------------------------------------------------------- #
def test_live_stream_streams_results_and_persists_finals(client, fake_deepgram_live):
    s = _new_session(client, "실시간 테스트", ["김민수"])
    messages = _run_live(client, s["id"], sample_rate=44100)

    assert fake_deepgram_live["sample_rate"] == 44100
    kinds = [m["type"] for m in messages]
    assert kinds == ["interim", "final", "final", "closed"]
    assert messages[-1]["segments"] == 2

    conn = fake_deepgram_live["conn"]
    assert any(isinstance(x, bytes) for x in conn.sent), "audio bytes must be forwarded"
    assert json.loads(conn.sent[-1])["type"] == "CloseStream"

    detail = client.get(f"/api/sessions/{s['id']}").json()
    assert [seg["speaker_label"] for seg in detail["segments"]] == ["Speaker A", "Speaker B"]
    assert detail["segments"][0]["text"] == "견적 단가를 조정할 수 있을까요?"
    assert detail["status"] == "transcribed"
    assert detail["duration_seconds"] == pytest.approx(4.2, abs=0.01)  # last word ends at 4.2s
    client.delete(f"/api/sessions/{s['id']}")


def test_live_stream_rejects_unknown_session(client, fake_deepgram_live):
    with client.websocket_connect("/ws/live/does-not-exist") as ws:
        msg = ws.receive_json()
        assert msg["type"] == "error"
        assert "찾을 수 없습니다" in msg["message"]


def test_live_stream_requires_start_message(client, fake_deepgram_live):
    s = _new_session(client, "시작 누락")
    with client.websocket_connect(f"/ws/live/{s['id']}") as ws:
        ws.send_json({"type": "stop"})
        msg = ws.receive_json()
        assert msg["type"] == "error"
    client.delete(f"/api/sessions/{s['id']}")


def test_live_stream_without_deepgram_key_reports_clearly(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "deepgram_api_key", None)
    s = _new_session(client, "키 없음")
    messages = []
    with client.websocket_connect(f"/ws/live/{s['id']}") as ws:
        ws.send_json({"type": "start", "sample_rate": 16000})
        messages.append(ws.receive_json())
    assert messages[0]["type"] == "error"
    assert "DEEPGRAM_API_KEY" in messages[0]["message"]
    client.delete(f"/api/sessions/{s['id']}")


def test_live_stream_then_analyze_then_approve_and_export(client, fake_deepgram_live, fake_openai):
    s = _new_session(client, "실시간 분석", ["김민수"])
    _run_live(client, s["id"])

    analyzed = client.post(f"/api/sessions/{s['id']}/analyze").json()
    assert analyzed["status"] == "ready"
    assert analyzed["title"] == "견적 단가 협상"
    assert analyzed["summary"]["engine"].startswith("openai:")
    assert len(analyzed["summary"]["three_line_summary"]) == 3
    assert [u.speaker for u in fake_openai["utterances"]] == ["Speaker A", "Speaker B"]

    item = next(a for a in analyzed["action_items"] if a["status"] == "suggested")
    assert client.post(f"/api/actions/items/{item['id']}/approve").json()["status"] == "approved"

    event = analyzed["calendar_events"][0]
    assert client.post(f"/api/actions/events/{event['id']}/approve").json()["status"] == "approved"
    assert any(e["id"] == event["id"] for e in client.get("/api/calendar/events").json())

    ics = client.get("/api/calendar/export.ics")
    assert ics.status_code == 200
    assert "PRODID:-//BaroNote//Agent//KO" in ics.text
    assert "SUMMARY:김민수 미팅" in ics.text
    client.delete(f"/api/sessions/{s['id']}")


# --------------------------------------------------------------------------- #
# Upload, analysis and provider errors
# --------------------------------------------------------------------------- #
def test_upload_transcribes_with_diarization_and_sets_title(client, fake_deepgram_file):
    s = _new_session(client, "새 세션")
    resp = client.post(
        f"/api/sessions/{s['id']}/upload", files={"file": ("분기 회의.wav", b"RIFF" + b"0" * 200, "audio/wav")}
    )
    body = resp.json()
    assert resp.status_code == 200
    assert body["status"] == "transcribed"
    assert len(body["segments"]) == 3
    assert body["title"] == "분기 회의"
    client.delete(f"/api/sessions/{s['id']}")


def test_upload_without_deepgram_key_is_503(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "deepgram_api_key", None)
    s = _new_session(client, "키 없는 업로드")
    resp = client.post(f"/api/sessions/{s['id']}/upload", files={"file": ("a.wav", b"RIFF" + b"0" * 64, "audio/wav")})
    assert resp.status_code == 503
    assert "DEEPGRAM_API_KEY" in resp.json()["detail"]
    client.delete(f"/api/sessions/{s['id']}")


def test_upload_rejects_unsupported_type(client):
    s = _new_session(client, "업로드")
    resp = client.post(f"/api/sessions/{s['id']}/upload", files={"file": ("x.txt", b"hi", "text/plain")})
    assert resp.status_code == 400
    client.delete(f"/api/sessions/{s['id']}")


def test_analyze_without_openai_key_uses_local_engine(client, monkeypatch, fake_deepgram_file):
    monkeypatch.setattr(get_settings(), "openai_api_key", None)
    s = _new_session(client, "오프라인 분석")
    client.post(f"/api/sessions/{s['id']}/upload", files={"file": ("a.wav", b"RIFF" + b"0" * 64, "audio/wav")})
    analyzed = client.post(f"/api/sessions/{s['id']}/analyze").json()
    assert analyzed["summary"]["engine"] == "local-rules"
    assert any("메일" in a["title"] and a["priority"] == "high" for a in analyzed["action_items"])
    client.delete(f"/api/sessions/{s['id']}")


def test_offline_paste_then_analyze_extracts_meeting(client, monkeypatch):
    """No keys at all: a pasted transcript goes through the local engine and yields a calendar suggestion."""
    monkeypatch.setattr(get_settings(), "openai_api_key", None)
    monkeypatch.setattr(get_settings(), "deepgram_api_key", None)
    s = _new_session(client, "붙여넣기 회의", ["김민수"])
    lines = [
        {"speaker_label": "Speaker B", "speaker_name": "김민수", "start_sec": 0, "end_sec": 4,
         "text": "그럼 최종 미팅을 다음 주 화요일 오후 2시에 잡죠."},
        {"speaker_label": "Speaker A", "speaker_name": "나", "start_sec": 4, "end_sec": 9,
         "text": "네, 다음 주 화요일 오후 2시에 본사 회의실에서 뵙겠습니다."},
    ]
    assert client.post(f"/api/sessions/{s['id']}/segments", json=lines).status_code == 200
    analyzed = client.post(f"/api/sessions/{s['id']}/analyze").json()
    assert analyzed["summary"]["engine"] == "local-rules"
    event = analyzed["calendar_events"][0]
    assert event["title"] == "김민수 미팅"
    assert event["location"] == "본사 회의실"
    assert event["start_iso"].endswith("T14:00:00+09:00")
    client.delete(f"/api/sessions/{s['id']}")


def test_analyze_provider_failure_is_502(client, monkeypatch, fake_deepgram_file):
    from app.errors import ProviderError

    async def _boom(*args, **kwargs):
        raise ProviderError("OpenAI 요청이 실패했습니다")

    monkeypatch.setattr(analysis_service, "analyze_transcript", _boom)
    s = _new_session(client, "장애 분석")
    client.post(f"/api/sessions/{s['id']}/upload", files={"file": ("a.wav", b"RIFF" + b"0" * 64, "audio/wav")})
    resp = client.post(f"/api/sessions/{s['id']}/analyze")
    assert resp.status_code == 502
    client.delete(f"/api/sessions/{s['id']}")


def test_analyze_without_transcript_is_rejected(client, fake_openai):
    s = _new_session(client, "빈 세션")
    assert client.post(f"/api/sessions/{s['id']}/analyze").status_code == 400
    client.delete(f"/api/sessions/{s['id']}")


# --------------------------------------------------------------------------- #
# Sessions, speakers, previous context
# --------------------------------------------------------------------------- #
def test_previous_context_links_same_participant(client, fake_deepgram_live, fake_openai):
    first = _new_session(client, "첫 통화", ["한지민"])
    _run_live(client, first["id"])
    client.post(f"/api/sessions/{first['id']}/analyze")

    second = _new_session(client, "후속 통화", ["한지민"])
    detail = client.get(f"/api/sessions/{second['id']}").json()
    assert detail["previous_context"] is not None
    assert detail["previous_context"]["contact"] == "한지민"
    client.delete(f"/api/sessions/{first['id']}")
    client.delete(f"/api/sessions/{second['id']}")


def test_speaker_mapping(client, fake_deepgram_live):
    s = _new_session(client, "화자 매핑")
    _run_live(client, s["id"])
    detail = client.patch(f"/api/sessions/{s['id']}/speakers", json={"mapping": {"Speaker B": "김민수"}}).json()
    names = {seg["speaker_name"] for seg in detail["segments"] if seg["speaker_label"] == "Speaker B"}
    assert names == {"김민수"}
    client.delete(f"/api/sessions/{s['id']}")


def test_rename_session(client):
    s = _new_session(client, "임시")
    resp = client.patch(f"/api/sessions/{s['id']}", json={"title": "  정식 제목  "})
    assert resp.status_code == 200
    assert resp.json()["title"] == "정식 제목"
    client.delete(f"/api/sessions/{s['id']}")


def test_rename_rejects_empty_title(client):
    s = _new_session(client, "임시")
    assert client.patch(f"/api/sessions/{s['id']}", json={"title": ""}).status_code == 422
    client.delete(f"/api/sessions/{s['id']}")


def test_pagination(client):
    created = [_new_session(client, f"페이지 {i}") for i in range(3)]
    page = client.get("/api/sessions", params={"limit": 2, "offset": 0}).json()
    assert len(page) == 2
    for s in created:
        client.delete(f"/api/sessions/{s['id']}")


def test_delete_session(client):
    s = _new_session(client, "삭제 대상")
    assert client.delete(f"/api/sessions/{s['id']}").status_code == 204
    assert client.get(f"/api/sessions/{s['id']}").status_code == 404


# --------------------------------------------------------------------------- #
# Search, contacts, CORS
# --------------------------------------------------------------------------- #
def test_search_finds_transcript_keyword(client, fake_deepgram_live, fake_openai):
    s = _new_session(client, "검색 대상")
    _run_live(client, s["id"])
    client.post(f"/api/sessions/{s['id']}/analyze")
    hits = client.get("/api/search", params={"q": "견적 단가"}).json()
    assert any(h["session_id"] == s["id"] for h in hits)
    client.delete(f"/api/sessions/{s['id']}")


def test_search_empty_query_is_validation_error(client):
    assert client.get("/api/search", params={"q": ""}).status_code == 422


def test_contacts_create_and_duplicate(client):
    name = f"테스트{datetime.now().timestamp():.0f}"
    assert client.post("/api/contacts", json={"name": name}).status_code == 201
    assert client.post("/api/contacts", json={"name": name}).status_code == 409


def test_cors_allows_loopback_origins_on_any_port(client):
    for origin in ("http://localhost:3000", "http://127.0.0.1:3000", "http://127.0.0.1:5173"):
        resp = client.options("/api/sessions", headers={"Origin": origin, "Access-Control-Request-Method": "POST"})
        assert resp.headers.get("access-control-allow-origin") == origin, origin


def test_cors_blocks_foreign_origin(client):
    resp = client.options(
        "/api/sessions", headers={"Origin": "https://evil.example.com", "Access-Control-Request-Method": "POST"}
    )
    assert "access-control-allow-origin" not in resp.headers


def test_contact_delete(client):
    name = f"삭제{datetime.now().timestamp():.0f}"
    created = client.post("/api/contacts", json={"name": name}).json()
    assert client.delete(f"/api/contacts/{created['id']}").status_code == 204
    assert client.delete(f"/api/contacts/{created['id']}").status_code == 404
    assert all(c["id"] != created["id"] for c in client.get("/api/contacts").json())
