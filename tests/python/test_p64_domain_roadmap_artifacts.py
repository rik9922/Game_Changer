"""Integrity tests for P64 Domain Decision Matrix, Competitor Registry & Roadmap Docs."""

from __future__ import annotations

import json
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
MATRIX_PATH = (
    REPO_ROOT / "implementation" / "evidence" / "phase-64" / "p64_domain_decision_matrix.json"
)
DOC_DIR = REPO_ROOT / "docs" / "research" / "roadmap" / "p64"


def test_p64_decision_matrix_math_tam_disclosure_and_licences() -> None:
    assert MATRIX_PATH.is_file()
    data = json.loads(MATRIX_PATH.read_text(encoding="utf-8"))
    assert data["schema_version"] == "p64.domain_decision_matrix.v1"

    criteria = data["criteria"]
    assert len(criteria) == 14
    total_weight = sum(float(c["weight"]) for c in criteria)
    assert abs(total_weight - 1.0) < 1e-6

    domains = data["domains"]
    assert len(domains) == 4
    by_id = {d["id"]: d for d in domains}
    assert set(by_id.keys()) == {
        "manufacturing_surface_inspection",
        "microscopy_materials_research",
        "agriculture_seed_crop",
        "civil_engineering_surface",
    }

    for dom in domains:
        recomputed = sum(float(c["weight"]) * int(dom["scores"][c["id"]]) for c in criteria)
        for c in criteria:
            score = int(dom["scores"][c["id"]])
            assert 1 <= score <= 5
        assert abs(recomputed - float(dom["weighted_score"])) < 1e-3

    # Verify top ranking & explicit deferrals match evidence-backed order
    assert (
        by_id["manufacturing_surface_inspection"]["weighted_score"]
        > by_id["microscopy_materials_research"]["weighted_score"]
        > by_id["agriculture_seed_crop"]["weighted_score"]
        > by_id["civil_engineering_surface"]["weighted_score"]
    )
    assert by_id["agriculture_seed_crop"]["disposition"] == "DEFERRED"
    assert by_id["civil_engineering_surface"]["disposition"] == "DEFERRED"

    # Zero-fabrication TAM/SAM/SOM disclosure
    assert data["tam_sam_som"]["status"] == "OMITTED_NO_VERIFIED_FREE_PRIMARY_DATA"

    # Competitor sources & dates present
    assert len(data["competitors"]) >= 8
    for comp in data["competitors"]:
        assert str(comp["official_url"]).startswith("https://")
        assert comp["accessed_date"] == "2026-12-19"

    # Licence safety rules preserved
    lic_by_id = {item["dataset_id"]: item for item in data["licence_register"]}
    assert lic_by_id["mvtec_ad"]["status"] == "REJECTED"
    assert lic_by_id["plantvillage_disease"]["status"] == "DEFERRED"
    assert lic_by_id["amazon_visa_20220922"]["status"] == "APPROVED"

    # Roadmap markdown deliverables exist
    for doc_name in (
        "P64_DOMAIN_COMPARISON_AND_MARKET_RESEARCH.md",
        "P64_NEXT_TASK_PACK_RECOMMENDATION_AND_ROADMAP.md",
    ):
        doc_path = DOC_DIR / doc_name
        assert doc_path.is_file()
        assert len(doc_path.read_text(encoding="utf-8")) > 500
