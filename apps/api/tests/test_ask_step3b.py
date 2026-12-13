"""Ask step 3b: the check step says what it checked."""
from app.ai.ask import steps
from app.ai.ask.tools import ToolBag, run_tool
from tests.test_ask_step2b import VENDORS, sample


def _bag():
    bag = ToolBag(graph=sample(), seen_ids=set())
    run_tool(bag, "aggregate", VENDORS)
    return bag


def test_vendor_counts_are_returned_for_the_table():
    assert run_tool(ToolBag(graph=sample(), seen_ids=set()), "aggregate", VENDORS)["vendors_without_cost"] == 2


def test_check_step_says_what_was_checked():
    assert steps.checking_step(None)["label"] == "Checked the answer"
    assert steps.checking_step("evidence_not_a_list")["label"].startswith("Checked the answer against the lookups: needed a correction")
