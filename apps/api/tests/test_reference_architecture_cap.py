"""Free includes 1 reference architecture; paid packs are unlimited. Pure plan helpers (no DB)."""
from app.services.plan_features import (
    PLAN_MAX_REFERENCE_ARCHITECTURES,
    plan_max_reference_architectures,
    reference_architecture_limit_message,
)


def test_plan_max_reference_architectures():
    assert PLAN_MAX_REFERENCE_ARCHITECTURES["free"] == 1
    assert plan_max_reference_architectures("free") == 1
    assert plan_max_reference_architectures("FREE") == 1
    assert plan_max_reference_architectures(None) == 1
    for plan in ("starter", "team", "business", "solo", "growth"):
        assert plan_max_reference_architectures(plan) is None, plan


def test_reference_architecture_limit_message():
    msg = reference_architecture_limit_message("free")
    assert msg == (
        "Your Free plan includes 1 reference architecture. "
        "Upgrade in Plan & billing to create more, or delete your existing one."
    )
