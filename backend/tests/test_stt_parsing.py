"""Unit tests for Deepgram result parsing (no network)."""

from app.services.stt_service import parse_live_result, speaker_label


def test_final_result_uses_dominant_speaker_and_word_span():
    msg = {
        "type": "Results",
        "is_final": True,
        "channel": {
            "alternatives": [
                {
                    "transcript": "견적 단가 조정",
                    "words": [
                        {"start": 1.0, "end": 1.3, "speaker": 1},
                        {"start": 1.4, "end": 1.8, "speaker": 1},
                        {"start": 2.0, "end": 2.5, "speaker": 0},
                    ],
                }
            ]
        },
    }
    evt = parse_live_result(msg)
    assert evt == {"type": "final", "speaker": "Speaker B", "start_sec": 1.0, "end_sec": 2.5, "text": "견적 단가 조정"}


def test_interim_result_is_marked_interim():
    msg = {"type": "Results", "is_final": False, "channel": {"alternatives": [{"transcript": "견적", "words": []}]}}
    evt = parse_live_result(msg)
    assert evt["type"] == "interim"
    assert evt["speaker"] == "Speaker A"


def test_empty_and_metadata_messages_are_ignored():
    assert parse_live_result({"type": "Metadata"}) is None
    assert parse_live_result({"type": "UtteranceEnd"}) is None
    assert parse_live_result({"type": "Results", "is_final": True, "channel": {"alternatives": [{"transcript": "  "}]}}) is None


def test_speaker_labels():
    assert speaker_label(0) == "Speaker A"
    assert speaker_label(2) == "Speaker C"
