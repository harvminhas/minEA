from app.ai.ask.context import company_context_preamble
from app.services.workspace_settings import clean_settings, company_context_payload, merge_settings


def test_company_context_is_kept_alongside_architecture_toggle():
    cleaned = clean_settings({"architectureAdvanced": True, "companyContext": "  Builds homes.  ", "companyWebsite": "https://example.com", "evil": 1})
    assert cleaned == {
        "architectureAdvanced": True,
        "companyContext": "Builds homes.",
        "companyWebsite": "https://example.com",
    }


def test_toggling_advanced_keeps_company_context():
    current = {"companyContext": "Builds homes.", "companyWebsite": "example.com"}
    merged = merge_settings(current, {"architectureAdvanced": True})
    assert merged["companyContext"] == "Builds homes."
    assert merged["architectureAdvanced"] is True


def test_saving_context_keeps_toggle_and_empty_clears():
    current = {"architectureAdvanced": False, "companyContext": "Old", "companyWebsite": "old.example"}
    merged = merge_settings(current, {"companyContext": "New priorities", "companyWebsite": ""})
    assert merged == {"architectureAdvanced": False, "companyContext": "New priorities"}


def test_company_context_payload_defaults():
    assert company_context_payload({}, True) == {"companyContext": "", "companyWebsite": "", "stored": True}


def test_ask_preamble_includes_saved_company_context():
    class G:
        _company_context = {"companyContext": "We build homes and want AI governance.", "companyWebsite": "https://homes.example"}

    text = company_context_preamble(G())
    assert text.startswith("COMPANY CONTEXT")
    assert "We build homes and want AI governance." in text
    assert "Website: https://homes.example" in text


def test_ask_preamble_empty_when_nothing_saved():
    class G:
        pass

    assert company_context_preamble(G()) == ""
    class H:
        _company_context = {"companyContext": "", "companyWebsite": ""}

    assert company_context_preamble(H()) == ""


def test_product_gap_rule_removed():
    from pathlib import Path

    src = (Path(__file__).resolve().parents[1] / "app" / "services" / "architecture_gaps.py").read_text()
    assert "Product" not in src
    assert "reference no capabilities" not in src
