# P63 Device & Hardware Execution Runbook (MacBook Air M5 + Mobile Companion)

- **Target Host:** Apple Silicon MacBook Air M5 (`16 GB` unified memory, `512 GB` SSD, local PostgreSQL + Node/Fastify API + Python Vision Worker).
- **Capture Clients:** Workstation browser webcam (`http://localhost:5173` / HTTPS LAN origin) and LAN-paired mobile browser (`https://<host-lan-ip>:5173/mobile` — see [`CAMERA_CAPTURE_AND_LAN_HTTPS.md`](../../operations/CAMERA_CAPTURE_AND_LAN_HTTPS.md)).

---

## 1. Pre-Session Preflight (Zero-Budget Local Stack)

1. **Verify clean repository & tests before physical capture:**
   ```bash
   just check
   ./scripts/release/install-and-verify.sh
   ```
2. **Start local stack:**
   - Ensure PostgreSQL is running (`camera_intel` / `camera_intel_test`), launch Fastify API + Python Vision Worker (`heavy_compute_slot_0` respects `16 GB` unified memory cap), and verify `/health` + `/admin/diagnostics` report local CPU/MPS capabilities cleanly.
3. **Storage & Thermal Guard:**
   - Confirm `>= 20 GB` free SSD space before recording multi-minute H.264/WebM live sessions or high-resolution RAW/PNG specimen bursts.
   - Keep MacBook Air M5 on an open, ventilated hard desk surface; monitor `worker_rss_mb` (`~150–165 MiB` baseline during `5`-min soak) and thermal state during sustained `5–10 FPS` streaming.

---

## 2. Workstation & Paired Mobile Companion Capture Checklist

1. **Calibration Shot First (`P34`):**
   - Open **Calibration Manager** (`/calibration`) -> print/mount the ChArUco board (`>= 6` angled views spanning center & corners) or co-planar reference rule at working distance (`20–35 cm`).
   - Run calibration solve -> verify RMS reprojection error `<= 0.5 px` -> activate profile (`status = verified`).
   - Run an independent check-object measurement (`calibration_reference_measurements.template.csv`) without changing lens focus or tripod height.
2. **Device Pairing (Mobile Companion over LAN HTTPS):**
   - Open **Device Pairing** (`/devices`) -> generate QR pairing token (`POST /api/v1/devices/pairing`).
   - Scan/open LAN HTTPS URL on phone (`https://<lan-ip>:<port>/mobile`), accept local CA trust if self-signed on LAN, verify rear `1x` camera enumerates cleanly in `MobileLiveStreamPanel`, and run a 5-frame test stream.
3. **Live Analysis vs Batch Still Verification:**
   - For **Live stationary bench** capture: select `particle-inspection` or `manufacturing-surface-inspection`, select verified calibration profile (optional), set `target_fps = 5` (`stationary_bench`), run **10–15 s** capture, trigger **P15 Promote Snapshot** cleanly, and verify snapshot asset ID appears in `/media`.
   - For **Batch dataset specimens (`P63-B`):** capture original uncompressed PNGs via Capture Studio or Mobile Companion -> allow background `P15` verification (`sha256`, probe dimensions) -> tag `specimen_id`, `batch_id`, `material_name`, and `acquisition_group_key` in UI/API -> verify identical physical specimens share the same `acquisition_group_key`.
4. **Offline Queue Recovery Test (Optional Field Simulation):**
   - Temporarily toggle offline mode on mobile companion during chunked upload / live metadata stop -> reconnect LAN -> verify `OfflineSyncCenterPage` (`/settings/sync`) drains pending operations cleanly without duplicate records or corrupted SHA-256 checksums.

---

## 3. Executing `P63-B` Once Physical Specimens & Ground Truth Exist

Place approved specimen images + populated manifests/CSVs into git-ignored local directory `data/external/physical_specimens/<bundle_name>/` following [`data/templates/p63/`](../../../data/templates/p63/), then run:

1. **Re-check P63-A readiness & verify bundle integrity:**
   ```bash
   .venv/bin/python scripts/validation/run_p63_physical_validation_harness.py \
     --bundle-dir data/external/physical_specimens/<bundle_name> \
     --out implementation/evidence/phase-63/p63_physical_eval_<bundle_name>.json
   ```
2. **Enforce scientific integrity rules on output:**
   - Never pass `--allow-dry-run` for real `P63-B` evidence (that flag tags output `tier0_dry_run_not_physical_validation`).
   - Do not mark `P63-B` passed if any specimen fails SHA-256 custody checks, leaks `acquisition_group_key` across splits, or has `independent_of_model != true`.
