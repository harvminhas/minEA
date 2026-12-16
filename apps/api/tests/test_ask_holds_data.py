"""Ask: filter and show systems by the data they hold (Sensitive data page rules)."""
import uuid
from types import SimpleNamespace

from app.ai.ask.context import build_context
from app.ai.ask.graph import Edge, WorkspaceGraph, _raw, _record
from app.ai.ask.loop import SYSTEM
from app.ai.ask.record_filters import clean_filters
from app.ai.ask.tools import ToolBag, run_tool, tool_specs


class Obj(SimpleNamespace):
    def __getattr__(self, key):
        return None


def obj(kind, name, props=None, status="active"):
    return Obj(id=str(uuid.uuid5(uuid.NAMESPACE_DNS, name)), type=kind, name=name, properties=props or {}, status=status)


ACF = obj("application", "ACF List", {"holds_data": ["customer"]})
PAYROLL = obj("application", "Payroll", {"holds_data": ["employee"]})
LEDGER = obj("application", "Ledger", {"holds_data": ["financial", "employee"]})
NONE = obj("application", "Whiteboard", {"holds_data": ["none"]})
CRM = obj("application", "Suggested CRM", {"category": "crm"})
PLAIN = obj("application", "Plain App")
OLD = obj("application", "Old CRM", {"holds_data": ["customer"]}, status="retired")
LINKED = obj("application", "Linked App", {"holds_data": ["none"]})
CUSTOMERS = obj("data_object", "Customer records", {"sensitive_kind": "customer"})
ALL = [ACF, PAYROLL, LEDGER, NONE, CRM, PLAIN, OLD, LINKED, CUSTOMERS]
EDGES = [Edge(LINKED.id, CUSTOMERS.id, "owns", "", {})]


def graph():
    recs = {r.id: r for r in (_record(o, {}) for o in ALL) if r}
    return WorkspaceGraph(records=recs, edges=EDGES, objects=[_raw(o, {}) for o in ALL])


def names(result):
    return sorted(item["name"] for item in result["items"])


def test_filter_customer_includes_stored_linked_and_suggested():
    bag = ToolBag(graph=graph(), seen_ids=set())
    result = run_tool(bag, "filter_records", {"holds_data": "customer"})
    assert names(result) == ["ACF List", "Linked App", "Suggested CRM"]
    assert result["total"] == 3
    assert result["filters_applied"] == {"holds_data": "customer"}
    by_name = {item["name"]: item for item in result["items"]}
    assert by_name["ACF List"]["holds_data"] == ["customer"]
    assert "holds_data_suggested" not in by_name["ACF List"]
    assert by_name["Suggested CRM"]["holds_data_suggested"] is True
    assert "holds_data_suggested" not in by_name["Linked App"]


def test_filter_employee_financial_none_and_type():
    bag = ToolBag(graph=graph(), seen_ids=set())
    assert names(run_tool(bag, "filter_records", {"holds_data": "employee"})) == ["Ledger", "Payroll"]
    assert names(run_tool(bag, "filter_records", {"holds_data": "financial"})) == ["Ledger"]
    assert names(run_tool(bag, "filter_records", {"holds_data": "none"})) == ["Whiteboard"]
    assert names(run_tool(bag, "filter_records", {"holds_data": "customer", "type": "application"})) == ["ACF List", "Linked App", "Suggested CRM"]
    every = {item["name"]: item for item in run_tool(bag, "filter_records", {})["items"]}
    assert every["Ledger"]["holds_data"] == ["financial", "employee"]
    assert "holds_data" not in every["Plain App"]
    assert "holds_data" not in every["Old CRM"]


def test_clean_filters_keeps_holds_data():
    assert clean_filters({"holds_data": " Customer "}) == {"holds_data": "Customer"}


def test_context_lines_show_holds_data():
    lines = {line.split(" | ")[1]: line for line in build_context(graph()).splitlines() if " | " in line}
    assert lines["ACF List"].endswith("holds data: customer")
    assert lines["Ledger"].endswith("holds data: financial, employee")
    assert lines["Whiteboard"].endswith("holds data: none")
    assert lines["Suggested CRM"].endswith("holds data: customer (suggested)")
    assert lines["Linked App"].endswith("holds data: customer")
    assert "holds data" not in lines["Plain App"]


def test_prompt_points_to_holds_data_filter_and_ai_gate_stays():
    assert "filter_records with holds_data" in SYSTEM
    assert "answer only from ai_landscape customer_data" not in SYSTEM
    spec = next(t for t in tool_specs(include_ai=False) if t["name"] == "filter_records")
    assert "holds_data" in spec["input_schema"]["properties"]
    assert "holds_data" in spec["description"]
    assert "ai_landscape" not in [t["name"] for t in tool_specs(include_ai=False)]
