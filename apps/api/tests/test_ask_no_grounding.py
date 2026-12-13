"""Ask no longer checks numbers or names: the AI's answer is shown as written (with a disclaimer on
screen). Unknown ids are dropped from the answer, never a reason to reject it. Only a reply that
can't be read as JSON falls back to the name search."""
import asyncio
from types import SimpleNamespace

from app.ai.ask import loop
from app.ai.ask.graph import Rec, WorkspaceGraph
from tests.test_ask_engine import FakeModels, _call_response, _reply, _text_response


def _graph():
    adobe = Rec(id="adobe", raw_type="application", type="application", name="Adobe", kind="", owner_team="Sales & Marketing",
                owner_person="Christine Brill", vendor=None, vendor_names=[], annual=None, cost_note=None, renewal=None,
                lifecycle=None, criticality=None)
    return WorkspaceGraph(records={"adobe": adobe}, edges=[], objects=[{"id": "adobe", "type": "application", "name": "Adobe", "properties": {}}])


def _run(monkeypatch, script):
    models = FakeModels(script)
    monkeypatch.setattr(loop, "is_configured", lambda: True)
    monkeypatch.setattr(loop, "model_name", lambda: "gemini-2.5-flash")
    monkeypatch.setattr(loop, "get_client", lambda: SimpleNamespace(aio=SimpleNamespace(models=models)))
    import uuid
    ctx = SimpleNamespace(workspace=SimpleNamespace(id=uuid.uuid4()), org_id=uuid.uuid4())

    async def collect():
        return await loop.answer_with_model(None, ctx, "do we use Adobe?", graph=_graph())

    return asyncio.run(collect()), models


def _answer(text, **extra):
    return {"headline": "Yes, Adobe is used", "answer_markdown": text, "yes_no": "yes", "item_ids": ["adobe"], **extra}


def test_number_not_in_the_data_is_shown(monkeypatch):
    text = "Yes, Adobe is used by 12 people in Sales & Marketing."
    final, models = _run(monkeypatch, [_call_response("search_records", {"text": "adobe"}), _text_response(_answer(text))])
    assert final["source"] == "llm" and final["answer_text"] == text
    assert models.calls == 2


def test_twenty_is_shown(monkeypatch):
    text = "Yes, Adobe is used by about twenty people."
    final, _ = _run(monkeypatch, [_call_response("search_records", {"text": "adobe"}), _text_response(_answer(text))])
    assert final["source"] == "llm" and final["answer_text"] == text


def test_unknown_cited_id_is_dropped_not_rejected(monkeypatch):
    answer = _answer("Yes, Adobe is used [1] [2].", citations=[{"n": 1, "record_id": "adobe"}, {"n": 2, "record_id": "ghost"}],
                     item_ids=["adobe", "ghost"])
    final, models = _run(monkeypatch, [_call_response("search_records", {"text": "adobe"}), _text_response(answer)])
    assert final["source"] == "llm"
    assert [c["record_id"] for c in final["citations"]] == ["adobe"]
    assert final["item_ids"] == ["adobe"]
    assert "[2]" not in final["answer_text"] and "Yes, Adobe is used" in final["answer_text"]
    assert models.calls == 2


def test_shape_slip_after_a_correction_is_still_shown(monkeypatch):
    answer = _answer("Yes, Adobe is used.", evidence="Adobe is an application")
    final, _ = _run(monkeypatch, [_text_response(answer), _text_response(answer)])
    assert final["source"] == "llm" and final["answer_text"] == "Yes, Adobe is used."


def test_unreadable_reply_still_falls_back(monkeypatch):
    from google.genai import types
    final, _ = _run(monkeypatch, [_call_response("search_records", {"text": "adobe"}), _reply([types.Part.from_text(text="Yes, we use Adobe.")])])
    assert final["source"] == "fallback" and final["fallback_reason"] == "not_json"
