from __future__ import annotations

import hashlib
import math
from typing import Any

import cv2
import numpy as np
import pytest
from vision_worker.calibration import (
    CalibrationError,
    calibrate_charuco,
    calibrate_checkerboard,
    estimate_planar_homography,
    measure_planar_angle,
    measure_planar_distance,
    undistort_points_px,
)
from vision_worker.contracts import JobInputManifestItem
from vision_worker.processors import ProcessingError, dispatch_task_pack


def _render_distorted_planar_board(
    board_img: np.ndarray[Any, np.dtype[np.uint8]],
    width: int,
    height: int,
    camera_matrix: np.ndarray[Any, np.dtype[np.float64]],
    dist_coeffs: np.ndarray[Any, np.dtype[np.float64]],
    rvec: np.ndarray[Any, np.dtype[np.float64]],
    tvec: np.ndarray[Any, np.dtype[np.float64]],
    board_scale_mm_per_px: float,
) -> np.ndarray[Any, np.dtype[np.uint8]]:
    """Render a pinhole + Brown-Conrady distorted camera view of a planar target."""
    grid_x, grid_y = np.meshgrid(
        np.arange(width, dtype=np.float32), np.arange(height, dtype=np.float32)
    )
    rot, _ = cv2.Rodrigues(rvec)
    k_inv = np.linalg.inv(camera_matrix)

    # Undistort pixel grid rays to intersect Z=0 target plane, then sample board_img
    pts_px = np.stack([grid_x.ravel(), grid_y.ravel()], axis=1).reshape(-1, 1, 2).astype(np.float64)
    undist = cv2.undistortPoints(pts_px, camera_matrix, dist_coeffs, P=camera_matrix).reshape(-1, 2)
    rays = k_inv @ np.vstack([undist[:, 0], undist[:, 1], np.ones(len(undist))])
    r_inv = rot.T
    cam_origin_world = (-r_inv @ tvec).reshape(3)
    rays_world = r_inv @ rays
    scale = -cam_origin_world[2] / rays_world[2, :]
    world_xy = (cam_origin_world[:2, None] + scale * rays_world[:2, :]).T

    map_x = (world_xy[:, 0] / board_scale_mm_per_px).reshape(height, width).astype(np.float32)
    map_y = (world_xy[:, 1] / board_scale_mm_per_px).reshape(height, width).astype(np.float32)
    warped = cv2.remap(
        board_img,
        map_x,
        map_y,
        interpolation=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=180,
    )
    return np.asarray(warped, dtype=np.uint8)


def _make_checkerboard_sheet(
    cols: int, rows: int, sq_px: int
) -> np.ndarray[Any, np.dtype[np.uint8]]:
    w_cells = cols + 3
    h_cells = rows + 3
    sheet = np.full((h_cells * sq_px, w_cells * sq_px, 3), 245, dtype=np.uint8)
    for r in range(1, h_cells - 1):
        for c in range(1, w_cells - 1):
            if (r + c) % 2 == 0:
                y0, x0 = r * sq_px, c * sq_px
                sheet[y0 : y0 + sq_px, x0 : x0 + sq_px] = (15, 15, 15)
    return sheet


def test_checkerboard_intrinsics_and_edge_undistortion() -> None:
    cols, rows = 7, 5
    sq_px = 40
    square_size_mm = 20.0
    board_img = _make_checkerboard_sheet(cols, rows, sq_px)

    w, h = 800, 600
    true_k = np.array([[760.0, 0.0, 400.0], [0.0, 760.0, 300.0], [0.0, 0.0, 1.0]], dtype=np.float64)
    true_dist = np.array([-0.22, 0.06, 0.0, 0.0, 0.0], dtype=np.float64)

    poses = [
        (np.array([0.08, -0.05, 0.02]), np.array([-80.0, -60.0, 260.0])),
        (np.array([-0.28, 0.20, 0.12]), np.array([-115.0, -85.0, 270.0])),
        (np.array([0.26, 0.22, -0.14]), np.array([-35.0, -85.0, 275.0])),
        (np.array([-0.22, -0.25, 0.16]), np.array([-110.0, -30.0, 270.0])),
        (np.array([0.24, -0.22, -0.18]), np.array([-30.0, -30.0, 280.0])),
        (np.array([0.02, 0.30, 0.05]), np.array([-75.0, -65.0, 250.0])),
    ]

    views = [
        _render_distorted_planar_board(
            board_img,
            w,
            h,
            true_k,
            true_dist,
            rvec.astype(np.float64),
            tvec.astype(np.float64),
            square_size_mm / sq_px,
        )
        for rvec, tvec in poses
    ]

    cal = calibrate_checkerboard(views, cols, rows, square_size_mm, max_reprojection_error_px=1.0)
    assert cal["valid_views"] >= 4
    assert cal["reprojection_error_px"] < 0.5
    assert cal["dist_coeffs"][0] < -0.1

    # Verify edge undistortion reduces radial lens error substantially near image edge
    ideal_edge = np.array([[[700.0, 500.0]]], dtype=np.float32)
    norm_x = (700.0 - 400.0) / 760.0
    norm_y = (500.0 - 300.0) / 760.0
    r2 = norm_x * norm_x + norm_y * norm_y
    rad = 1.0 + true_dist[0] * r2 + true_dist[1] * r2 * r2
    distorted_edge = (norm_x * rad * 760.0 + 400.0, norm_y * rad * 760.0 + 300.0)

    raw_error_px = math.hypot(
        distorted_edge[0] - float(ideal_edge[0, 0, 0]),
        distorted_edge[1] - float(ideal_edge[0, 0, 1]),
    )
    corrected = undistort_points_px([distorted_edge], cal["camera_matrix"], cal["dist_coeffs"])[0]
    corrected_error_px = math.hypot(corrected[0] - 700.0, corrected[1] - 500.0)
    assert raw_error_px > 15.0
    assert corrected_error_px < 2.5


def test_charuco_calibration_succeeds_across_views() -> None:
    aruco_dict = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_4X4_50)
    board = cv2.aruco.CharucoBoard((5, 7), 20.0, 14.0, aruco_dict)
    board_gray = board.generateImage((500, 700), marginSize=30, borderBits=1)
    board_bgr = np.asarray(cv2.cvtColor(board_gray, cv2.COLOR_GRAY2BGR), dtype=np.uint8)

    w, h = 800, 600
    true_k = np.array([[780.0, 0.0, 400.0], [0.0, 780.0, 300.0], [0.0, 0.0, 1.0]], dtype=np.float64)
    true_dist = np.zeros(5, dtype=np.float64)
    poses = [
        (np.array([0.05, -0.04, 0.02]), np.array([-70.0, -90.0, 330.0])),
        (np.array([-0.18, 0.12, 0.06]), np.array([-72.0, -85.0, 350.0])),
        (np.array([0.16, 0.14, -0.07]), np.array([-68.0, -92.0, 345.0])),
        (np.array([-0.12, -0.15, 0.10]), np.array([-65.0, -88.0, 365.0])),
    ]
    views = [
        _render_distorted_planar_board(
            board_bgr,
            w,
            h,
            true_k,
            true_dist,
            rvec.astype(np.float64),
            tvec.astype(np.float64),
            100.0 / 440.0,
        )
        for rvec, tvec in poses
    ]

    cal = calibrate_charuco(views, 5, 7, 20.0, 14.0, max_reprojection_error_px=1.5)
    assert cal["valid_views"] >= 3
    assert cal["reprojection_error_px"] < 1.0


def test_controlled_planar_homography_accuracy_under_2_percent() -> None:
    # Project planar points from Z=0 into tilted camera with radial lens distortion
    true_k = np.array([[920.0, 0.0, 640.0], [0.0, 920.0, 360.0], [0.0, 0.0, 1.0]], dtype=np.float64)
    true_dist = np.array([-0.18, 0.04, 0.0, 0.0, 0.0], dtype=np.float64)
    rvec = np.array([[0.32], [-0.22], [0.14]], dtype=np.float64)
    tvec = np.array([[-55.0], [-45.0], [320.0]], dtype=np.float64)

    def project(mm_pts: list[tuple[float, float]]) -> list[tuple[float, float]]:
        obj = np.array([[x, y, 0.0] for x, y in mm_pts], dtype=np.float64)
        proj, _ = cv2.projectPoints(obj, rvec, tvec, true_k, true_dist)
        pts = proj.reshape(-1, 2)
        return [(float(p[0]), float(p[1])) for p in pts]

    cal_world = [(0.0, 0.0), (120.0, 0.0), (120.0, 90.0), (0.0, 90.0), (60.0, 45.0)]
    cal_px = project(cal_world)

    homog = estimate_planar_homography(
        cal_px,
        cal_world,
        camera_matrix=true_k.tolist(),
        dist_coeffs=true_dist.tolist(),
        max_residual_mm=1.0,
    )
    assert homog["rms_residual_mm"] < 0.1

    cal_cfg = {
        "calibration_profile_id": "cal_bench_h",
        "camera_matrix": true_k.tolist(),
        "dist_coeffs": true_dist.tolist(),
        "homography_px_to_mm": homog["homography_px_to_mm"],
        "rms_residual_mm": homog["rms_residual_mm"],
    }

    # Test multiple lengths & positions across the inspection plane
    segments = [
        ((10.0, 10.0), (35.0, 10.0), 25.0),
        ((20.0, 30.0), (70.0, 30.0), 50.0),
        ((10.0, 10.0), (90.0, 70.0), 100.0),
        ((85.0, 15.0), (85.0, 65.0), 50.0),
    ]
    for w1, w2, expected_mm in segments:
        px1, px2 = project([w1, w2])
        meas = measure_planar_distance(px1, px2, calibration=cal_cfg)
        assert meas["coordinate_space"] == "planar_mm"
        assert meas["unit"] == "mm"
        rel_err = abs(meas["value"] - expected_mm) / expected_mm
        assert rel_err <= 0.02

    # Test rectified 90-degree and 45-degree planar angles under tilt
    p1, pv, p3 = project([(15.0, 75.0), (15.0, 25.0), (65.0, 25.0)])
    ang90 = measure_planar_angle(p1, pv, p3, calibration=cal_cfg)
    assert abs(ang90["value"] - 90.0) < 0.2

    # Uncalibrated refusal & out-of-plane refusal
    uncal = measure_planar_distance(p1, p3, calibration=None)
    assert uncal["coordinate_space"] == "pixel"
    assert uncal["unit"] == "px"
    assert uncal["validity_status"] == "uncalibrated_pixel_only"

    oop = measure_planar_distance(p1, p3, calibration=cal_cfg, out_of_plane=True)
    assert oop["coordinate_space"] == "pixel"
    assert oop["unit"] == "px"
    assert oop["validity_status"] == "out_of_plane_unsupported"


def test_worker_calibration_check_and_calibrated_baseline_inspection() -> None:
    cols, rows = 6, 4
    sq_px = 35
    board_img = _make_checkerboard_sheet(cols, rows, sq_px)
    true_k = np.array([[720.0, 0.0, 320.0], [0.0, 720.0, 240.0], [0.0, 0.0, 1.0]], dtype=np.float64)
    true_dist = np.array([-0.15, 0.03, 0.0, 0.0, 0.0], dtype=np.float64)
    poses = [
        (np.array([0.08, -0.05, 0.02]), np.array([-70.0, -50.0, 310.0])),
        (np.array([-0.18, 0.12, 0.06]), np.array([-72.0, -55.0, 330.0])),
        (np.array([0.16, 0.14, -0.08]), np.array([-68.0, -48.0, 325.0])),
    ]
    encoded_inputs: list[tuple[JobInputManifestItem, bytes]] = []
    for idx, (rvec, tvec) in enumerate(poses):
        view = _render_distorted_planar_board(
            board_img,
            640,
            480,
            true_k,
            true_dist,
            rvec.astype(np.float64),
            tvec.astype(np.float64),
            20.0 / sq_px,
        )
        ok, png = cv2.imencode(".png", view)
        assert ok
        raw = png.tobytes()
        sha = hashlib.sha256(raw).hexdigest()
        manifest = JobInputManifestItem(
            asset_id=f"asset_cal_{idx}",
            sha256=sha,
            mime_type="image/png",
            byte_size=len(raw),
        )
        encoded_inputs.append((manifest, raw))

    result = dispatch_task_pack(
        "calibration-check",
        "0.1.0",
        encoded_inputs,
        {"target_type": "checkerboard", "cols": cols, "rows": rows, "square_size_mm": 20.0},
        max_pixels=25_000_000,
        worker_id="py-cal-test",
    )
    assert result.status == "complete"
    assert result.payload["reprojection_error_px"] < 1.0
    assert result.execution["algorithm_version"] == "opencv-calibration-0.1"

    # Insufficient views rejected cleanly
    with pytest.raises(ProcessingError) as exc_info:
        dispatch_task_pack(
            "calibration-check",
            "0.1.0",
            encoded_inputs[:2],
            {"target_type": "checkerboard"},
            max_pixels=25_000_000,
            worker_id="py-cal-test",
        )
    assert exc_info.value.error_code == "INSUFFICIENT_CALIBRATION_VIEWS"

    # Reject bad homography with high residual
    with pytest.raises(CalibrationError):
        estimate_planar_homography(
            [(0.0, 0.0), (100.0, 0.0), (100.0, 100.0), (0.0, 100.0), (50.0, 50.0)],
            [(0.0, 0.0), (50.0, 0.0), (50.0, 50.0), (0.0, 50.0), (45.0, 10.0)],
            max_residual_mm=1.0,
        )

    # Calibrated baseline-inspection returns planar_mm bbox_mm
    canvas = np.zeros((300, 400, 3), dtype=np.uint8)
    cv2.rectangle(canvas, (50, 60), (150, 120), (255, 255, 255), -1)
    ok_b, png_b = cv2.imencode(".png", canvas)
    assert ok_b
    raw_b = png_b.tobytes()
    manifest_b = JobInputManifestItem(
        asset_id="asset_part_1",
        sha256=hashlib.sha256(raw_b).hexdigest(),
        mime_type="image/png",
        byte_size=len(raw_b),
    )
    cal_base = dispatch_task_pack(
        "baseline-inspection",
        "0.1.0",
        [(manifest_b, raw_b)],
        {"calibration": {"calibration_profile_id": "cal_10px_mm", "pixels_per_mm": 10.0}},
        max_pixels=25_000_000,
        worker_id="py-cal-test",
    )
    assert cal_base.payload["coordinate_space"] == "planar_mm"
    region0 = cal_base.payload["items"][0]["regions"][0]
    assert abs(region0["bbox_mm"]["width_mm"] - 10.1) < 0.5

    # Raw scale without calibration_profile_id must be refused and kept in pixel space
    raw_base = dispatch_task_pack(
        "baseline-inspection",
        "0.1.0",
        [(manifest_b, raw_b)],
        {"calibration": {"pixels_per_mm": 10.0}},
        max_pixels=25_000_000,
        worker_id="py-cal-test",
    )
    assert raw_base.payload["coordinate_space"] == "pixel"
    assert "calibration_refused:missing_calibration_profile_id" in raw_base.quality["flags"]
    assert "bbox_mm" not in raw_base.payload["items"][0]["regions"][0]

    # Expired calibration profile must also be refused
    expired_base = dispatch_task_pack(
        "baseline-inspection",
        "0.1.0",
        [(manifest_b, raw_b)],
        {
            "calibration": {
                "calibration_profile_id": "cal_expired",
                "pixels_per_mm": 10.0,
                "drift_assessment": {"drift_status": "expired"},
            }
        },
        max_pixels=25_000_000,
        worker_id="py-cal-test",
    )
    assert expired_base.payload["coordinate_space"] == "pixel"
    assert "calibration_refused:calibration_expired" in expired_base.quality["flags"]
    assert (
        expired_base.payload["calibration_provenance"]["measurement_coordinate_system"]
        == "pixel_space"
    )
    assert cal_base.payload["calibration_provenance"]["calibration_profile_id"] == "cal_10px_mm"

    # Direct measure_planar_distance caller must also refuse raw dicts without profile ID
    direct_refused = measure_planar_distance(
        (0.0, 0.0), (100.0, 0.0), calibration={"pixels_per_mm": 10.0}
    )
    assert direct_refused["coordinate_space"] == "pixel"
    assert direct_refused["validity_status"] == "missing_calibration_profile_id"
