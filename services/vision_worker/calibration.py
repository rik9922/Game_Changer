from __future__ import annotations

import math
from typing import Any, cast

import cv2
import numpy as np
from numpy.typing import NDArray


class CalibrationError(Exception):
    def __init__(self, error_code: str, message: str) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message


def calibrate_checkerboard(
    images: list[NDArray[np.uint8]],
    cols: int,
    rows: int,
    square_size_mm: float,
    *,
    max_reprojection_error_px: float = 1.5,
) -> dict[str, Any]:
    """Calibrate intrinsics + Brown-Conrady distortion from multi-view checkerboard images."""
    if cols < 3 or rows < 3:
        raise CalibrationError(
            "INVALID_TARGET_SPEC", "Checkerboard must have at least 3x3 inner corners"
        )
    if square_size_mm <= 0:
        raise CalibrationError("INVALID_TARGET_SPEC", "square_size_mm must be positive")
    if len(images) < 3:
        raise CalibrationError(
            "INSUFFICIENT_CALIBRATION_VIEWS",
            "Checkerboard calibration requires at least 3 multi-angle views",
        )

    pattern_size = (cols, rows)
    objp = np.zeros((rows * cols, 3), np.float32)
    objp[:, :2] = np.mgrid[0:cols, 0:rows].T.reshape(-1, 2) * float(square_size_mm)

    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 1e-4)
    obj_points: list[NDArray[np.float32]] = []
    img_points: list[NDArray[np.float32]] = []
    img_size: tuple[int, int] | None = None

    for image in images:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
        h, w = int(gray.shape[0]), int(gray.shape[1])
        if img_size is None:
            img_size = (w, h)
        elif img_size != (w, h):
            raise CalibrationError(
                "INCONSISTENT_IMAGE_SIZE",
                f"Calibration views must share resolution; expected {img_size}, got {(w, h)}",
            )

        found, corners = cv2.findChessboardCorners(
            gray,
            pattern_size,
            None,
            flags=cv2.CALIB_CB_ADAPTIVE_THRESH + cv2.CALIB_CB_NORMALIZE_IMAGE,
        )
        if not found:
            continue

        refined = cv2.cornerSubPix(gray, corners, (5, 5), (-1, -1), criteria)
        obj_points.append(objp)
        img_points.append(np.asarray(refined, dtype=np.float32))

    if len(img_points) < 3 or img_size is None:
        raise CalibrationError(
            "INSUFFICIENT_CALIBRATION_VIEWS",
            f"Detected valid checkerboard corners in only {len(img_points)} views (need >= 3)",
        )

    init_camera = np.eye(3, dtype=np.float64)
    init_dist = np.zeros((5, 1), dtype=np.float64)
    rms_error, camera_matrix, dist_coeffs, rvecs, tvecs = cv2.calibrateCamera(
        obj_points,
        img_points,
        img_size,
        init_camera,
        init_dist,
    )

    per_view_errors: list[float] = []
    for idx in range(len(obj_points)):
        projected, _ = cv2.projectPoints(
            obj_points[idx], rvecs[idx], tvecs[idx], camera_matrix, dist_coeffs
        )
        diff = img_points[idx].reshape(-1, 2) - np.asarray(projected, dtype=np.float32).reshape(
            -1, 2
        )
        err = float(np.sqrt(np.mean(np.sum(diff * diff, axis=1))))
        per_view_errors.append(round(err, 4))

    rms_val = round(float(rms_error), 4)
    if rms_val > max_reprojection_error_px:
        raise CalibrationError(
            "INVALID_CALIBRATION_REPROJECTION",
            (
                f"Checkerboard RMS reprojection error {rms_val} px exceeds limit "
                f"({max_reprojection_error_px} px)"
            ),
        )

    return {
        "method": "checkerboard",
        "image_size": {"width": img_size[0], "height": img_size[1]},
        "valid_views": len(img_points),
        "total_views": len(images),
        "reprojection_error_px": rms_val,
        "per_view_errors_px": per_view_errors,
        "camera_matrix": np.round(camera_matrix, 6).tolist(),
        "dist_coeffs": np.round(dist_coeffs.reshape(-1), 6).tolist(),
        "reference_target": {
            "cols": cols,
            "rows": rows,
            "square_size_mm": float(square_size_mm),
        },
    }


def calibrate_charuco(
    images: list[NDArray[np.uint8]],
    squares_x: int,
    squares_y: int,
    square_length_mm: float,
    marker_length_mm: float,
    *,
    dictionary_id: int = cv2.aruco.DICT_4X4_50,
    max_reprojection_error_px: float = 1.5,
) -> dict[str, Any]:
    """Calibrate camera intrinsics from multi-view ChArUco board images."""
    if squares_x < 3 or squares_y < 3:
        raise CalibrationError(
            "INVALID_TARGET_SPEC", "ChArUco board must have at least 3x3 squares"
        )
    if square_length_mm <= 0 or marker_length_mm <= 0 or marker_length_mm >= square_length_mm:
        raise CalibrationError(
            "INVALID_TARGET_SPEC",
            "ChArUco requires positive square_length_mm > marker_length_mm > 0",
        )
    if len(images) < 3:
        raise CalibrationError(
            "INSUFFICIENT_CALIBRATION_VIEWS",
            "ChArUco calibration requires at least 3 multi-angle views",
        )

    aruco_dict = cv2.aruco.getPredefinedDictionary(dictionary_id)
    board = cv2.aruco.CharucoBoard(
        (squares_x, squares_y), float(square_length_mm), float(marker_length_mm), aruco_dict
    )
    detector = cv2.aruco.CharucoDetector(board)

    obj_points: list[NDArray[np.float32]] = []
    img_points: list[NDArray[np.float32]] = []
    img_size: tuple[int, int] | None = None

    for image in images:
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
        h, w = int(gray.shape[0]), int(gray.shape[1])
        if img_size is None:
            img_size = (w, h)
        elif img_size != (w, h):
            raise CalibrationError(
                "INCONSISTENT_IMAGE_SIZE",
                f"Calibration views must share resolution; expected {img_size}, got {(w, h)}",
            )

        charuco_corners, charuco_ids, _marker_corners, _marker_ids = detector.detectBoard(gray)
        if charuco_ids is None or len(charuco_ids) < 6:
            continue

        matched_obj, matched_img = board.matchImagePoints(cast(Any, charuco_corners), charuco_ids)
        if len(matched_obj) < 6:
            continue

        obj_points.append(np.asarray(matched_obj, dtype=np.float32))
        img_points.append(np.asarray(matched_img, dtype=np.float32))

    if len(img_points) < 3 or img_size is None:
        raise CalibrationError(
            "INSUFFICIENT_CALIBRATION_VIEWS",
            f"Detected valid ChArUco corners in only {len(img_points)} views (need >= 3)",
        )

    init_camera = np.eye(3, dtype=np.float64)
    init_dist = np.zeros((5, 1), dtype=np.float64)
    rms_error, camera_matrix, dist_coeffs, _rvecs, _tvecs = cv2.calibrateCamera(
        obj_points,
        img_points,
        img_size,
        init_camera,
        init_dist,
    )

    rms_val = round(float(rms_error), 4)
    if rms_val > max_reprojection_error_px:
        raise CalibrationError(
            "INVALID_CALIBRATION_REPROJECTION",
            (
                f"ChArUco RMS reprojection error {rms_val} px exceeds limit "
                f"({max_reprojection_error_px} px)"
            ),
        )

    return {
        "method": "charuco",
        "image_size": {"width": img_size[0], "height": img_size[1]},
        "valid_views": len(img_points),
        "total_views": len(images),
        "reprojection_error_px": rms_val,
        "camera_matrix": np.round(camera_matrix, 6).tolist(),
        "dist_coeffs": np.round(dist_coeffs.reshape(-1), 6).tolist(),
        "reference_target": {
            "squares_x": squares_x,
            "squares_y": squares_y,
            "square_length_mm": float(square_length_mm),
            "marker_length_mm": float(marker_length_mm),
        },
    }


def undistort_points_px(
    points_px: list[tuple[float, float]],
    camera_matrix: list[list[float]],
    dist_coeffs: list[float],
) -> list[tuple[float, float]]:
    if not points_px:
        return []
    k = np.asarray(camera_matrix, dtype=np.float64)
    d = np.asarray(dist_coeffs, dtype=np.float64)
    pts = np.asarray(points_px, dtype=np.float64).reshape(-1, 1, 2)
    undistorted = cv2.undistortPoints(pts, k, d, P=k)
    reshaped = undistorted.reshape(-1, 2)
    return [(float(p[0]), float(p[1])) for p in reshaped]


def undistort_image(
    image: NDArray[np.uint8],
    camera_matrix: list[list[float]],
    dist_coeffs: list[float],
) -> NDArray[np.uint8]:
    k = np.asarray(camera_matrix, dtype=np.float64)
    d = np.asarray(dist_coeffs, dtype=np.float64)
    out = cv2.undistort(image, k, d, None, k)
    return np.asarray(out, dtype=np.uint8)


def estimate_planar_homography(
    image_points_px: list[tuple[float, float]],
    world_points_mm: list[tuple[float, float]],
    *,
    camera_matrix: list[list[float]] | None = None,
    dist_coeffs: list[float] | None = None,
    max_residual_mm: float = 2.0,
) -> dict[str, Any]:
    if len(image_points_px) < 4 or len(image_points_px) != len(world_points_mm):
        raise CalibrationError(
            "INVALID_HOMOGRAPHY_POINTS",
            "Planar homography requires >= 4 matching (image_px, world_mm) point pairs",
        )

    src_pts = (
        undistort_points_px(image_points_px, camera_matrix, dist_coeffs)
        if camera_matrix is not None and dist_coeffs is not None
        else image_points_px
    )
    src_arr = np.asarray(src_pts, dtype=np.float64).reshape(-1, 1, 2)
    dst_arr = np.asarray(world_points_mm, dtype=np.float64).reshape(-1, 1, 2)

    homography, _mask = cv2.findHomography(src_arr, dst_arr, method=0)
    if homography is None or abs(float(np.linalg.det(homography))) < 1e-12:
        raise CalibrationError(
            "INVALID_HOMOGRAPHY", "Degenerate or collinear correspondence geometry"
        )

    projected = cv2.perspectiveTransform(src_arr, homography).reshape(-1, 2)
    truth = dst_arr.reshape(-1, 2)
    diffs = projected - truth
    rms_mm = float(np.sqrt(np.mean(np.sum(diffs * diffs, axis=1))))

    if rms_mm > max_residual_mm:
        raise CalibrationError(
            "INVALID_HOMOGRAPHY_RESIDUAL",
            f"Homography RMS residual {rms_mm:.4f} mm exceeds limit ({max_residual_mm} mm)",
        )

    return {
        "homography_px_to_mm": np.round(homography, 9).tolist(),
        "rms_residual_mm": round(rms_mm, 5),
        "point_count": len(image_points_px),
        "intrinsics_undistortion_applied": camera_matrix is not None and dist_coeffs is not None,
    }


def _apply_homography(
    homography: list[list[float]], pt: tuple[float, float]
) -> tuple[float, float]:
    h = np.asarray(homography, dtype=np.float64)
    w = float(h[2, 0] * pt[0] + h[2, 1] * pt[1] + h[2, 2])
    if abs(w) < 1e-9:
        raise CalibrationError("HOMOGRAPHY_SINGULARITY", "Point projected near homography horizon")
    x = float((h[0, 0] * pt[0] + h[0, 1] * pt[1] + h[0, 2]) / w)
    y = float((h[1, 0] * pt[0] + h[1, 1] * pt[1] + h[1, 2]) / w)
    return (x, y)


def validate_runtime_calibration_payload(
    calibration: dict[str, Any] | None,
    *,
    require_server_flag: bool = False,
) -> tuple[bool, str | None, dict[str, Any] | None]:
    """Ensure planar physical scaling only uses verified server calibration profiles."""
    if not isinstance(calibration, dict):
        return False, "missing_calibration", None
    if calibration.get("out_of_plane") is True:
        return False, "out_of_plane_unsupported", None
    if calibration.get("calibration_verified_server") is False:
        return False, "unverified_client_scale_refused", None
    if require_server_flag and calibration.get("calibration_verified_server") is not True:
        return False, "unverified_client_scale_refused", None

    cal_id = calibration.get("calibration_profile_id")
    if not isinstance(cal_id, str) or not cal_id.strip():
        return False, "missing_calibration_profile_id", None

    status = calibration.get("status")
    if isinstance(status, str) and status in ("revoked", "superseded", "invalid", "expired"):
        return False, f"calibration_{status}", None

    drift = calibration.get("drift_assessment")
    if isinstance(drift, dict) and drift.get("drift_status") == "expired":
        return False, "calibration_expired", None

    normalized = dict(calibration)
    if "pixels_per_mm" not in normalized and "homography_px_to_mm" not in normalized:
        raw_scale = normalized.get("scale_mm_per_px") or normalized.get("mm_per_pixel")
        if isinstance(raw_scale, (int, float)) and float(raw_scale) > 0:
            normalized["pixels_per_mm"] = 1.0 / float(raw_scale)

    has_homography = isinstance(normalized.get("homography_px_to_mm"), list)
    ppm = normalized.get("pixels_per_mm")
    has_ppm = isinstance(ppm, (int, float)) and float(ppm) > 0
    if not has_homography and not has_ppm:
        return False, "intrinsics_only_no_planar_scale", None

    return True, None, normalized


def _prepare_points_mm(
    points_px: list[tuple[float, float]],
    calibration: dict[str, Any] | None,
    *,
    out_of_plane: bool,
) -> tuple[list[tuple[float, float]] | None, str, dict[str, Any]]:
    if out_of_plane:
        return None, "out_of_plane_unsupported", {"physical_units_refused": True}
    if calibration is None:
        return None, "uncalibrated_pixel_only", {}

    ok, refusal_reason, cal_cfg = validate_runtime_calibration_payload(calibration)
    if not ok or cal_cfg is None:
        return None, refusal_reason or "uncalibrated_pixel_only", {"physical_units_refused": True}

    cam = cal_cfg.get("camera_matrix")
    dist = cal_cfg.get("dist_coeffs")
    pts = (
        undistort_points_px(points_px, cam, dist)
        if isinstance(cam, list) and isinstance(dist, list)
        else points_px
    )

    h = cal_cfg.get("homography_px_to_mm")
    ppm = cal_cfg.get("pixels_per_mm")
    if isinstance(h, list):
        mapped = [_apply_homography(h, p) for p in pts]
        p0 = _apply_homography(h, pts[0])
        px1 = _apply_homography(h, (pts[0][0] + 1.0, pts[0][1]))
        py1 = _apply_homography(h, (pts[0][0], pts[0][1] + 1.0))
        mm_per_px = 0.5 * (
            math.hypot(px1[0] - p0[0], px1[1] - p0[1]) + math.hypot(py1[0] - p0[0], py1[1] - p0[1])
        )
        return (
            mapped,
            "valid",
            {
                "mm_per_px": mm_per_px,
                "scale_relative_uncertainty": float(
                    cal_cfg.get("scale_relative_uncertainty", 0.005)
                ),
                "homography_rms_residual_mm": float(cal_cfg.get("rms_residual_mm", 0.0)),
            },
        )
    if isinstance(ppm, (int, float)) and float(ppm) > 0:
        scale = float(ppm)
        mapped = [(p[0] / scale, p[1] / scale) for p in pts]
        return (
            mapped,
            "valid",
            {
                "mm_per_px": 1.0 / scale,
                "scale_relative_uncertainty": float(
                    cal_cfg.get("scale_relative_uncertainty", 0.005)
                ),
                "homography_rms_residual_mm": 0.0,
            },
        )

    return None, "uncalibrated_pixel_only", {}


def measure_planar_distance(
    p1_px: tuple[float, float],
    p2_px: tuple[float, float],
    *,
    calibration: dict[str, Any] | None = None,
    out_of_plane: bool = False,
    pixel_sigma_px: float = 0.5,
) -> dict[str, Any]:
    pixel_dist = math.hypot(p2_px[0] - p1_px[0], p2_px[1] - p1_px[1])
    mapped, validity, meta = _prepare_points_mm(
        [p1_px, p2_px], calibration, out_of_plane=out_of_plane
    )
    if mapped is None:
        return {
            "value": round(pixel_dist, 4),
            "unit": "px",
            "coordinate_space": "pixel",
            "validity_status": validity,
            "uncertainty": {
                "abs_uncertainty": round(math.sqrt(2.0) * pixel_sigma_px, 4),
                "unit": "px",
            },
            "calibration_profile_id": (
                calibration.get("calibration_profile_id") if calibration else None
            ),
        }

    dist_mm = math.hypot(mapped[1][0] - mapped[0][0], mapped[1][1] - mapped[0][1])
    loc_sigma = math.sqrt(2.0) * pixel_sigma_px * float(meta["mm_per_px"])
    scale_sigma = dist_mm * float(meta["scale_relative_uncertainty"])
    residual_sigma = math.sqrt(2.0) * float(meta["homography_rms_residual_mm"])
    abs_unc = math.sqrt(loc_sigma**2 + scale_sigma**2 + residual_sigma**2)
    return {
        "value": round(dist_mm, 4),
        "unit": "mm",
        "coordinate_space": "planar_mm",
        "validity_status": validity,
        "uncertainty": {
            "abs_uncertainty": round(abs_unc, 4),
            "relative_uncertainty_pct": round((abs_unc / dist_mm) * 100.0, 3)
            if dist_mm > 1e-9
            else None,
            "unit": "mm",
        },
        "calibration_profile_id": calibration.get("calibration_profile_id")
        if calibration
        else None,
    }


def measure_planar_angle(
    p1_px: tuple[float, float],
    vertex_px: tuple[float, float],
    p3_px: tuple[float, float],
    *,
    calibration: dict[str, Any] | None = None,
    out_of_plane: bool = False,
    pixel_sigma_px: float = 0.5,
) -> dict[str, Any]:
    def _angle(a: tuple[float, float], v: tuple[float, float], b: tuple[float, float]) -> float:
        v1x, v1y = a[0] - v[0], a[1] - v[1]
        v2x, v2y = b[0] - v[0], b[1] - v[1]
        m1, m2 = math.hypot(v1x, v1y), math.hypot(v2x, v2y)
        if m1 < 1e-6 or m2 < 1e-6:
            raise CalibrationError("INVALID_ANGLE", "Angle legs must be non-zero")
        cos_t = max(-1.0, min(1.0, (v1x * v2x + v1y * v2y) / (m1 * m2)))
        return math.degrees(math.acos(cos_t))

    raw_deg = _angle(p1_px, vertex_px, p3_px)
    mapped, validity, meta = _prepare_points_mm(
        [p1_px, vertex_px, p3_px], calibration, out_of_plane=out_of_plane
    )
    if mapped is None:
        return {
            "value": round(raw_deg, 4),
            "unit": "deg",
            "coordinate_space": "pixel",
            "validity_status": validity,
            "uncertainty": {"pixel_localization_sigma_px": pixel_sigma_px, "unit": "deg"},
            "calibration_profile_id": (
                calibration.get("calibration_profile_id") if calibration else None
            ),
        }

    rect_deg = _angle(mapped[0], mapped[1], mapped[2])
    l1 = max(1e-3, math.hypot(mapped[0][0] - mapped[1][0], mapped[0][1] - mapped[1][1]))
    l2 = max(1e-3, math.hypot(mapped[2][0] - mapped[1][0], mapped[2][1] - mapped[1][1]))
    endpoint_sigma = math.hypot(
        pixel_sigma_px * float(meta["mm_per_px"]), float(meta["homography_rms_residual_mm"])
    )
    abs_unc = math.degrees(math.hypot(endpoint_sigma / l1, endpoint_sigma / l2))
    return {
        "value": round(rect_deg, 4),
        "unit": "deg",
        "coordinate_space": "planar_mm",
        "validity_status": validity,
        "uncertainty": {"abs_uncertainty": round(abs_unc, 4), "unit": "deg"},
        "calibration_profile_id": calibration.get("calibration_profile_id")
        if calibration
        else None,
    }
