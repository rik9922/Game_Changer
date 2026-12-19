"""P63 Physical Validation Readiness, Chain-of-Custody & Independent Ground-Truth Evaluator.

Enforces `§12` scientific integrity rules:
- Strictly separates `P63-A` software/SOP readiness from `P63-B` physical specimen execution.
- Refuses to treat `tier0_dry_run_fixture` bundles as Tier 2 physical product qualification.
- Prohibits circular validation (`independent_of_model` must be `True`).
- Enforces cross-split `acquisition_group_key` isolation and SHA-256 original media custody.
"""

from __future__ import annotations

import csv
import hashlib
import json
import math
from pathlib import Path
from typing import Any

from vision_worker.adapters import execute_trusted_task_pack
from vision_worker.contracts import JobInputManifestItem

PROTOCOL_ID = "p63.physical_validation.v1"
REQUIRED_TEMPLATES = (
    "physical_capture_manifest.template.json",
    "particle_ground_truth.template.csv",
    "manufacturing_defect_ground_truth.template.csv",
    "microscopy_morphology_ground_truth.template.csv",
    "calibration_reference_measurements.template.csv",
)


class PhysicalBundleError(ValueError):
    """Structured error raised when a physical capture bundle violates custody or GT integrity."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(f"{code}: {message}")
        self.code = code
        self.message = message


def _safe_resolve_under(base_dir: Path, relpath: str) -> Path:
    base_resolved = base_dir.resolve()
    candidate = (base_resolved / relpath).resolve()
    try:
        candidate.relative_to(base_resolved)
    except ValueError as exc:
        raise PhysicalBundleError(
            "PATH_TRAVERSAL_REJECTED",
            f"Relative path {relpath!r} escapes bundle root",
        ) from exc
    return candidate


def _guess_mime(path: Path) -> str:
    ext = path.suffix.lower()
    if ext == ".png":
        return "image/png"
    if ext == ".webp":
        return "image/webp"
    return "image/jpeg"


def validate_physical_bundle(bundle_dir: Path, *, allow_dry_run: bool = False) -> dict[str, Any]:
    """Validate manifest, chain-of-custody, safety/privacy flags, group splits & SHA-256 digests."""
    manifest_path = bundle_dir / "physical_capture_manifest.json"
    if not manifest_path.is_file():
        raise PhysicalBundleError("MISSING_MANIFEST", f"Missing {manifest_path}")

    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict):
        raise PhysicalBundleError("INVALID_MANIFEST", "Manifest root must be a JSON object")

    tier = str(manifest.get("tier", ""))
    if tier == "tier0_dry_run_fixture":
        if not allow_dry_run:
            raise PhysicalBundleError(
                "DRY_RUN_NOT_TIER2_PHYSICAL",
                "Dry-run fixture rejected without allow_dry_run=True; cannot qualify P63-B",
            )
        evidence_tier = "tier0_dry_run_not_physical_validation"
    elif tier == "tier2_physical_qualification":
        evidence_tier = "tier2_physical_qualification"
    else:
        raise PhysicalBundleError(
            "UNSUPPORTED_TIER",
            f"Unsupported bundle tier {tier!r}; expected 'tier2_physical_qualification'",
        )

    if manifest.get("safety_signoff") is not True:
        raise PhysicalBundleError(
            "CUSTODY_POLICY_VIOLATION", "safety_signoff must explicitly be true"
        )
    if manifest.get("privacy_consent_verified") is not True:
        raise PhysicalBundleError(
            "CUSTODY_POLICY_VIOLATION", "privacy_consent_verified must explicitly be true"
        )

    custody = manifest.get("chain_of_custody")
    if not isinstance(custody, dict):
        raise PhysicalBundleError("CUSTODY_POLICY_VIOLATION", "chain_of_custody object is required")
    for role in ("intake_by", "captured_by", "measured_by"):
        val = str(custody.get(role, "")).strip()
        if not val:
            raise PhysicalBundleError(
                "CUSTODY_POLICY_VIOLATION", f"chain_of_custody.{role} must be non-empty"
            )

    specimens = manifest.get("specimens")
    if not isinstance(specimens, list) or not specimens:
        raise PhysicalBundleError("MISSING_SPECIMENS", "specimens list must be non-empty")

    group_to_splits: dict[str, set[str]] = {}
    verified_specimens: list[dict[str, Any]] = []
    for raw_spec in specimens:
        if not isinstance(raw_spec, dict):
            raise PhysicalBundleError("INVALID_SPECIMEN", "Specimen entry must be an object")
        spec_id = str(raw_spec.get("specimen_id", "")).strip()
        group_key = str(raw_spec.get("acquisition_group_key", "")).strip()
        split_name = str(raw_spec.get("split", "")).strip() or "holdout_test"
        rel_img = str(raw_spec.get("image_relpath", "")).strip()
        expected_sha = str(raw_spec.get("image_sha256", "")).strip().lower()
        if not spec_id or not group_key or not rel_img or len(expected_sha) != 64:
            raise PhysicalBundleError(
                "MISSING_SPECIMEN_FIELD",
                f"Specimen {spec_id or '<unknown>'} missing required custody/hash fields",
            )
        if raw_spec.get("independent_of_model") is not True:
            raise PhysicalBundleError(
                "INDEPENDENT_GT_VIOLATION",
                f"Specimen {spec_id} must set independent_of_model=true",
            )

        group_to_splits.setdefault(group_key, set()).add(split_name)
        img_path = _safe_resolve_under(bundle_dir, rel_img)
        if not img_path.is_file():
            raise PhysicalBundleError("MISSING_MEDIA_FILE", f"Specimen image missing: {rel_img}")
        raw_bytes = img_path.read_bytes()
        actual_sha = hashlib.sha256(raw_bytes).hexdigest().lower()
        if actual_sha != expected_sha:
            raise PhysicalBundleError(
                "SHA256_MISMATCH",
                f"Digest mismatch for {rel_img}: expected {expected_sha}, got {actual_sha}",
            )

        verified_specimens.append(
            {
                **raw_spec,
                "specimen_id": spec_id,
                "acquisition_group_key": group_key,
                "split": split_name,
                "image_path": str(img_path),
                "image_sha256": actual_sha,
                "byte_size": len(raw_bytes),
                "mime_type": _guess_mime(img_path),
            }
        )

    leaking_groups = sorted(g for g, sp in group_to_splits.items() if len(sp) > 1)
    if leaking_groups:
        raise PhysicalBundleError(
            "GROUP_LEAKAGE_DETECTED",
            f"acquisition_group_key spans multiple splits: {leaking_groups}",
        )

    return {
        "schema_version": "p63.validated_bundle.v1",
        "evidence_tier": evidence_tier,
        "protocol_id": str(manifest.get("protocol_id", PROTOCOL_ID)),
        "domain": str(manifest.get("domain", "materials")),
        "task_pack_id": str(manifest.get("task_pack_id", "particle-inspection")),
        "task_pack_version": str(manifest.get("task_pack_version", "0.1.0")),
        "calibration_profile": manifest.get("calibration_profile"),
        "specimen_count": len(verified_specimens),
        "distinct_acquisition_groups": len(group_to_splits),
        "specimens": verified_specimens,
    }


def compute_cohens_kappa(rater_a: list[str], rater_b: list[str]) -> float:
    """Compute nominal Cohen's kappa coefficient for two independent raters."""
    if len(rater_a) != len(rater_b) or not rater_a:
        return 0.0
    n = len(rater_a)
    labels = sorted(set(rater_a) | set(rater_b))
    agree = sum(1 for a, b in zip(rater_a, rater_b, strict=True) if a == b)
    p_o = agree / float(n)
    p_e = sum((rater_a.count(lbl) / float(n)) * (rater_b.count(lbl) / float(n)) for lbl in labels)
    if p_e >= 1.0 - 1e-12:
        return 1.0 if abs(p_o - 1.0) < 1e-12 else 0.0
    return round((p_o - p_e) / (1.0 - p_e), 4)


def _check_gt_row_independent(row: dict[str, Any], row_idx: int) -> None:
    raw_flag = str(row.get("independent_of_model", "")).strip().lower()
    if raw_flag not in {"true", "1", "yes"}:
        raise PhysicalBundleError(
            "INDEPENDENT_GT_VIOLATION",
            f"GT row {row_idx} ({row.get('specimen_id', '')}) violates independent_of_model",
        )


def evaluate_particle_physical_gt(
    gt_rows: list[dict[str, Any]],
    pred_by_specimen: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Compare physical tally & caliper GT against independent model/CV predictions."""
    if not gt_rows:
        return {"evaluated_specimens": 0}

    abs_errs: list[float] = []
    signed_errs: list[float] = []
    pct_errs: list[float] = []
    rater_ok = 0
    rater_total = 0
    foreign_ok = 0
    foreign_total = 0
    caliper_abs_errs: list[float] = []
    caliper_within_unc = 0
    abstained_count = 0

    for idx, row in enumerate(gt_rows):
        _check_gt_row_independent(row, idx)
        spec_id = str(row["specimen_id"]).strip()
        gt_count = int(float(row["adjudicated_particle_count"]))
        ra = str(row.get("rater_a_count", "")).strip()
        rb = str(row.get("rater_b_count", "")).strip()
        if ra and rb:
            rater_total += 1
            tol = max(1, round(0.05 * max(1, gt_count)))
            if abs(int(float(ra)) - int(float(rb))) <= tol:
                rater_ok += 1

        pred = pred_by_specimen.get(spec_id, {})
        if pred.get("abstained") is True:
            abstained_count += 1
        else:
            pred_count = int(pred.get("visible_particle_count", 0))
            err = float(pred_count - gt_count)
            signed_errs.append(err)
            abs_errs.append(abs(err))
            pct_errs.append((abs(err) / float(max(1, gt_count))) * 100.0)

            gt_f_str = str(row.get("expected_foreign_count", "")).strip()
            if gt_f_str:
                foreign_total += 1
                if int(pred.get("foreign_object_count", 0)) == int(float(gt_f_str)):
                    foreign_ok += 1

            cal_mm_str = str(row.get("caliper_major_mm", "")).strip()
            pred_mm = pred.get("median_major_mm")
            pred_unc = pred.get("major_mm_uncertainty")
            if cal_mm_str and isinstance(pred_mm, (int, float)):
                diff_mm = abs(float(pred_mm) - float(cal_mm_str))
                caliper_abs_errs.append(diff_mm)
                if isinstance(pred_unc, (int, float)) and diff_mm <= float(pred_unc):
                    caliper_within_unc += 1

    pct_sorted = sorted(pct_errs)
    med_pct = pct_sorted[len(pct_sorted) // 2] if pct_sorted else 0.0
    cal_rmse = (
        math.sqrt(sum(e * e for e in caliper_abs_errs) / len(caliper_abs_errs))
        if caliper_abs_errs
        else None
    )
    return {
        "evaluated_specimens": len(gt_rows),
        "abstained_count": abstained_count,
        "inter_rater_within_5pct_or_1_rate": (
            round(rater_ok / float(rater_total), 4) if rater_total else None
        ),
        "count_mae": round(sum(abs_errs) / len(abs_errs), 4) if abs_errs else None,
        "count_signed_bias": round(sum(signed_errs) / len(signed_errs), 4) if signed_errs else None,
        "median_abs_count_error_pct": round(med_pct, 4) if pct_errs else None,
        "foreign_object_exact_match_rate": (
            round(foreign_ok / float(foreign_total), 4) if foreign_total else None
        ),
        "caliper_pairs": len(caliper_abs_errs),
        "mm_mae": (
            round(sum(caliper_abs_errs) / len(caliper_abs_errs), 4) if caliper_abs_errs else None
        ),
        "mm_rmse": round(cal_rmse, 4) if cal_rmse is not None else None,
        "within_uncertainty_rate": (
            round(caliper_within_unc / float(len(caliper_abs_errs)), 4)
            if caliper_abs_errs
            else None
        ),
    }


def evaluate_manufacturing_physical_gt(
    gt_rows: list[dict[str, Any]],
    pred_by_specimen: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Compare adjudicated physical defect labels with surface-inspection predictions."""
    if not gt_rows:
        return {"evaluated_specimens": 0}

    ia: list[str] = []
    ib: list[str] = []
    tp = fp = fn = tn = abstained_count = 0

    for idx, row in enumerate(gt_rows):
        _check_gt_row_independent(row, idx)
        spec_id = str(row["specimen_id"]).strip()
        gt_lbl = str(row["adjudicated_label"]).strip().lower()
        gt_pos = gt_lbl in {"anomalous", "defect", "anomalous_candidate", "positive"}
        la = str(row.get("inspector_a_label", "")).strip().lower()
        lb = str(row.get("inspector_b_label", "")).strip().lower()
        if la and lb:
            ia.append(la)
            ib.append(lb)

        pred = pred_by_specimen.get(spec_id, {})
        if pred.get("abstained") is True:
            abstained_count += 1
            continue
        pred_pos = bool(pred.get("is_anomalous", False))
        if gt_pos and pred_pos:
            tp += 1
        elif not gt_pos and pred_pos:
            fp += 1
        elif gt_pos and not pred_pos:
            fn += 1
        else:
            tn += 1

    prec = tp / max(1, tp + fp)
    rec = tp / max(1, tp + fn)
    f1 = (2.0 * prec * rec) / max(1e-9, prec + rec)
    fpr = fp / max(1, fp + tn)
    return {
        "evaluated_specimens": len(gt_rows),
        "abstained_count": abstained_count,
        "inspector_cohens_kappa": compute_cohens_kappa(ia, ib) if ia else None,
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "precision": round(float(prec), 4),
        "recall": round(float(rec), 4),
        "f1": round(float(f1), 4),
        "normal_fpr": round(float(fpr), 4),
    }


def evaluate_microscopy_physical_gt(
    gt_rows: list[dict[str, Any]],
    pred_by_specimen: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Compare independent microscopy morphology GT against predicted counts & D50."""
    if not gt_rows:
        return {"evaluated_specimens": 0}

    count_abs_errs: list[float] = []
    d50_abs_errs_um: list[float] = []
    circ_abs_errs: list[float] = []
    abstained_count = 0
    calibrated_count = 0

    for idx, row in enumerate(gt_rows):
        _check_gt_row_independent(row, idx)
        spec_id = str(row["specimen_id"]).strip()
        pred = pred_by_specimen.get(spec_id, {})
        if pred.get("abstained") is True:
            abstained_count += 1
            continue

        gt_count = int(float(row["adjudicated_feature_count"]))
        pred_count = int(pred.get("feature_count", 0))
        count_abs_errs.append(abs(float(pred_count - gt_count)))

        ms = pred.get("morphology_summary")
        if isinstance(ms, dict):
            ref_d50 = str(row.get("reference_d50_um", "")).strip()
            pred_d50 = ms.get("d50_um")
            if pred.get("coordinate_space") == "calibrated_um" and isinstance(
                pred_d50, (int, float)
            ):
                calibrated_count += 1
                if ref_d50:
                    d50_abs_errs_um.append(abs(float(pred_d50) - float(ref_d50)))
            ref_circ = str(row.get("reference_mean_circularity", "")).strip()
            pred_circ = ms.get("mean_circularity")
            if ref_circ and isinstance(pred_circ, (int, float)):
                circ_abs_errs.append(abs(float(pred_circ) - float(ref_circ)))

    return {
        "evaluated_specimens": len(gt_rows),
        "abstained_count": abstained_count,
        "calibrated_um_specimens": calibrated_count,
        "feature_count_mae": (
            round(sum(count_abs_errs) / len(count_abs_errs), 4) if count_abs_errs else None
        ),
        "d50_um_mae": (
            round(sum(d50_abs_errs_um) / len(d50_abs_errs_um), 4) if d50_abs_errs_um else None
        ),
        "circularity_mae": (
            round(sum(circ_abs_errs) / len(circ_abs_errs), 4) if circ_abs_errs else None
        ),
    }


def evaluate_calibration_reference_gt(cal_rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Summarize physical check-object calibration accuracy & uncertainty coverage."""
    if not cal_rows:
        return {"count": 0}
    abs_errs: list[float] = []
    rms_errs: list[float] = []
    within_unc = 0
    for row in cal_rows:
        ref_mm = float(row["certified_reference_mm"])
        meas_mm = float(row["measured_planar_mm"])
        abs_e = abs(meas_mm - ref_mm)
        abs_errs.append(abs_e)
        unc_mm = float(row["reported_uncertainty_mm"])
        if abs_e <= unc_mm:
            within_unc += 1
        rms_errs.append(float(row["rms_reprojection_error_px"]))
    errs_sorted = sorted(abs_errs)
    p95_idx = min(len(errs_sorted) - 1, max(0, int(round(0.95 * (len(errs_sorted) - 1)))))
    return {
        "count": len(cal_rows),
        "max_abs_error_mm": round(max(abs_errs), 4),
        "mean_abs_error_mm": round(sum(abs_errs) / len(abs_errs), 4),
        "p95_abs_error_mm": round(errs_sorted[p95_idx], 4),
        "max_rms_reprojection_error_px": round(max(rms_errs), 4),
        "within_uncertainty_rate": round(within_unc / float(len(cal_rows)), 4),
    }


def _read_csv_rows(path: Path) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    with path.open("r", encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def _compute_repeat_stability(
    repeats_by_specimen: dict[str, list[dict[str, Any]]],
    pack_id: str,
) -> dict[str, Any]:
    """Summarize stability across repeat captures sharing the same physical specimen_id."""
    multi = {k: v for k, v in repeats_by_specimen.items() if len(v) >= 2}
    if not multi:
        return {
            "multi_repeat_specimens": 0,
            "max_count_spread_across_repeats": 0,
            "label_flip_count_across_repeats": 0,
            "repeat_consistency_rate": None,
        }

    max_count_spread = 0
    label_flips = 0
    consistent = 0
    for reps in multi.values():
        if pack_id == "particle-inspection":
            counts = [
                int(r.get("visible_particle_count", 0))
                for r in reps
                if r.get("abstained") is not True
            ]
            if len(counts) >= 2:
                spread = max(counts) - min(counts)
                max_count_spread = max(max_count_spread, spread)
                med = sorted(counts)[len(counts) // 2]
                if spread <= max(1, round(0.05 * max(1, med))):
                    consistent += 1
        elif pack_id == "microscopy-materials-morphology":
            counts = [
                int(r.get("feature_count", 0)) for r in reps if r.get("abstained") is not True
            ]
            if len(counts) >= 2:
                spread = max(counts) - min(counts)
                max_count_spread = max(max_count_spread, spread)
                med = sorted(counts)[len(counts) // 2]
                if spread <= max(1, round(0.05 * max(1, med))):
                    consistent += 1
        else:
            labels = {
                bool(r.get("is_anomalous", False)) for r in reps if r.get("abstained") is not True
            }
            if len(labels) > 1:
                label_flips += 1
            elif len(labels) == 1:
                consistent += 1

    return {
        "multi_repeat_specimens": len(multi),
        "max_count_spread_across_repeats": max_count_spread,
        "label_flip_count_across_repeats": label_flips,
        "repeat_consistency_rate": round(consistent / float(len(multi)), 4),
    }


def run_bundle_evaluation(bundle_dir: Path, *, allow_dry_run: bool = False) -> dict[str, Any]:
    """Validate custody/splits and execute Task Pack inference against attached CSV GT."""
    validated = validate_physical_bundle(bundle_dir, allow_dry_run=allow_dry_run)
    pack_id = validated["task_pack_id"]
    pack_ver = validated["task_pack_version"]
    params: dict[str, Any] = {}
    if isinstance(validated.get("calibration_profile"), dict):
        cal_cfg = validated["calibration_profile"]
        if cal_cfg.get("calibration_profile_id") and cal_cfg.get("pixels_per_mm"):
            params["calibration"] = cal_cfg
        if "stage_micrometer_um_per_px" in cal_cfg:
            params["stage_micrometer_um_per_px"] = cal_cfg["stage_micrometer_um_per_px"]
            params["stage_micrometer_verified"] = bool(
                cal_cfg.get("stage_micrometer_verified") is True
            )
            if "stage_micrometer_uncertainty_pct" in cal_cfg:
                params["stage_micrometer_uncertainty_pct"] = cal_cfg[
                    "stage_micrometer_uncertainty_pct"
                ]

    repeats_by_specimen: dict[str, list[dict[str, Any]]] = {}
    for spec in validated["specimens"]:
        raw_bytes = Path(spec["image_path"]).read_bytes()
        man = JobInputManifestItem(
            asset_id=f"{spec['specimen_id']}_r{spec.get('repeat_index', 1)}",
            mime_type=spec["mime_type"],
            sha256=spec["image_sha256"],
            byte_size=int(spec["byte_size"]),
        )
        env = execute_trusted_task_pack(
            pack_id,
            pack_ver,
            [(man, raw_bytes)],
            params,
            max_pixels=16_000_000,
            worker_id="p63-physical-harness",
        )
        item = env.payload["items"][0] if env.payload.get("items") else {}
        summary = dict(item)
        if pack_id == "particle-inspection":
            insts = item.get("instances", [])
            majors = [float(i["major_axis_mm"]) for i in insts if "major_axis_mm" in i]
            uncs = [
                float(i["equivalent_diameter_uncertainty_mm"])
                for i in insts
                if "equivalent_diameter_uncertainty_mm" in i
            ]
            if majors:
                summary["median_major_mm"] = sorted(majors)[len(majors) // 2]
            if uncs:
                summary["major_mm_uncertainty"] = sorted(uncs)[len(uncs) // 2]
        repeats_by_specimen.setdefault(spec["specimen_id"], []).append(summary)

    pred_by_specimen: dict[str, dict[str, Any]] = {}
    for spec_id, reps in repeats_by_specimen.items():
        non_abs = next((r for r in reps if r.get("abstained") is not True), None)
        pred_by_specimen[spec_id] = non_abs if non_abs is not None else reps[0]

    particle_rows = _read_csv_rows(bundle_dir / "particle_ground_truth.csv")
    mfg_rows = _read_csv_rows(bundle_dir / "manufacturing_defect_ground_truth.csv")
    micro_rows = _read_csv_rows(bundle_dir / "microscopy_morphology_ground_truth.csv")
    cal_rows = _read_csv_rows(bundle_dir / "calibration_reference_measurements.csv")

    return {
        "schema_version": "p63.physical_evaluation_result.v1",
        "evidence_tier": validated["evidence_tier"],
        "bundle_dir": str(bundle_dir),
        "task_pack_id": pack_id,
        "task_pack_version": pack_ver,
        "specimen_count": validated["specimen_count"],
        "distinct_acquisition_groups": validated["distinct_acquisition_groups"],
        "repeat_stability": _compute_repeat_stability(repeats_by_specimen, pack_id),
        "particle_eval": evaluate_particle_physical_gt(particle_rows, pred_by_specimen),
        "manufacturing_eval": evaluate_manufacturing_physical_gt(mfg_rows, pred_by_specimen),
        "microscopy_eval": evaluate_microscopy_physical_gt(micro_rows, pred_by_specimen),
        "calibration_eval": evaluate_calibration_reference_gt(cal_rows),
    }


def evaluate_p63_readiness(
    repo_root: Path,
    physical_drop_dir: Path | None = None,
) -> dict[str, Any]:
    """Audit P63-A software/protocol readiness and check P63-B physical specimen presence."""
    val_dir = repo_root / "docs" / "validation" / "p63-physical-readiness"
    tpl_dir = repo_root / "data" / "templates" / "p63"
    schema_path = repo_root / "apps" / "api" / "src" / "db" / "schema.ts"
    schema_text = schema_path.read_text(encoding="utf-8") if schema_path.is_file() else ""

    templates_ok = all((tpl_dir / name).is_file() for name in REQUIRED_TEMPLATES)
    if templates_ok:
        manifest_tpl = json.loads(
            (tpl_dir / "physical_capture_manifest.template.json").read_text(encoding="utf-8")
        )
        templates_ok = bool(manifest_tpl.get("protocol_id") == PROTOCOL_ID)

    checklist = {
        "sop_present": (val_dir / "P63_PHYSICAL_CAPTURE_SOP.md").is_file(),
        "gt_protocol_present": (val_dir / "P63_INDEPENDENT_GROUND_TRUTH_PROTOCOL.md").is_file(),
        "device_runbook_present": (val_dir / "P63_DEVICE_AND_HARDWARE_RUNBOOK.md").is_file(),
        "templates_present_and_valid": templates_ok,
        "dataset_schema_group_support": (
            "mediaAcquisitionGroups" in schema_text and "acquisitionGroupKey" in schema_text
        ),
        "task_pack_particle_present": (
            repo_root / "task-packs" / "particle-inspection" / "pack.json"
        ).is_file(),
        "task_pack_manufacturing_present": (
            repo_root / "task-packs" / "manufacturing-surface-inspection" / "pack.json"
        ).is_file(),
        "task_pack_microscopy_present": (
            repo_root / "task-packs" / "microscopy-materials-morphology" / "pack.json"
        ).is_file(),
        "calibration_module_present": (
            repo_root / "services" / "vision_worker" / "calibration.py"
        ).is_file(),
        "physical_validation_module_present": (
            repo_root / "services" / "vision_worker" / "physical_validation.py"
        ).is_file(),
        "benchmark_harness_present": (
            repo_root / "scripts" / "validation" / "run_p63_physical_validation_harness.py"
        ).is_file(),
    }

    drop_dir = physical_drop_dir or (repo_root / "data" / "external" / "physical_specimens")
    verified_tier2_bundles: list[str] = []
    if drop_dir.is_dir():
        for sub in sorted(drop_dir.iterdir()):
            if sub.is_dir() and (sub / "physical_capture_manifest.json").is_file():
                try:
                    validate_physical_bundle(sub, allow_dry_run=False)
                    verified_tier2_bundles.append(sub.name)
                except PhysicalBundleError:
                    continue

    p63_a_ready = all(checklist.values())
    p63_b_status = "PASS" if verified_tier2_bundles else "BLOCKED_BY_EXTERNAL_INPUT"
    return {
        "schema_version": "p63.readiness_report.v1",
        "protocol_id": PROTOCOL_ID,
        "p63_a_status": "READY" if p63_a_ready else "INCOMPLETE",
        "p63_b_status": p63_b_status,
        "p63_b_block_reason": (
            None
            if verified_tier2_bundles
            else (
                "No verified Tier 2 physical specimen capture bundle present in "
                "data/external/physical_specimens/"
            )
        ),
        "verified_tier2_bundles": verified_tier2_bundles,
        "checklist": checklist,
    }
