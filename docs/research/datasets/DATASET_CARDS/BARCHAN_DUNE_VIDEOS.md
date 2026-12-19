# Dataset Card — Barchan Dune Evolution Videos (`v1` & `v2`)

- **Dataset IDs:** `barchan_obstacles_v1` & `barchan_porous_barriers_v2`
- **DOIs:** `10.17632/8gs2jy37sf.1` (`v1`), `10.17632/2pv85njwpw.2` (`v2`)
- **Official URLs:**
  - `https://data.mendeley.com/datasets/8gs2jy37sf/1`
  - `https://data.mendeley.com/datasets/2pv85njwpw/2`
- **Verified Licence:** `CC BY 4.0` (`http://creativecommons.org/licenses/by/4.0`)
- **P58 Approval Status:** **`APPROVED_WITH_CONDITIONS`**
- **P58 Acquisition Status:** Metadata & sample SHA-256 catalogs recorded in [`barchan_obstacles_v1.official_catalog.sha256.json`](../../../../data/manifests/datasets/barchan_obstacles_v1.official_catalog.sha256.json) and [`barchan_porous_barriers_v2.official_catalog.sha256.json`](../../../../data/manifests/datasets/barchan_porous_barriers_v2.official_catalog.sha256.json); binary file downloads **`BLOCKED_BY_EXTERNAL_INPUT`** (`HTTP 403 cf-mitigated: challenge` on `data.mendeley.com/public-files/`).

## Observed FAIR API Inventory (`2026-12-17`)

- **`barchan_obstacles_v1` (`10.17632/8gs2jy37sf.1`):**
  - `120` `video/mp4` files + `Data_exper.xlsx` (`33,049` B, SHA-256 `6f4ea3cc49bbc71e45a2ceb55c3eaa2c1533f7a7c4fc2bd02a8aea0cceeaff61`).
  - Representative catalogued clips: `Fig1_a.mp4` (`3,267,008` B), `Fig1_b.mp4` (`3,375,660` B), `Fig1_c.mp4` (`4,740,641` B).
- **`barchan_porous_barriers_v2` (`10.17632/2pv85njwpw.2`):**
  - `84` `video/mp4` linkset entries (`1` superseded/unresolved linkset UUID skipped safely) + `Data_exper_.xlsx` (`46,479` B, SHA-256 `a8e8a5dad3d5256970850983967350f2707608c7059b8a8e430a6a0a52b353b8`).
  - Representative catalogued clips: `Fig1_a.mp4` (`1,592,994` B), `Fig1_c.mp4` (`7,603,702` B), `Fig1_d.mp4` (`4,238,038` B).

## Intended Tier 1 Use (`P61`)

- Real granular bedform motion video clips for benchmarking [`live_tracker.py`](../../../../services/vision_worker/live_tracker.py) ID continuity, `latest_frame_wins` scheduling, and bounded memory streaming once locally supplied via `--barchan1-local-zip` / `--barchan2-local-zip`.

## Known Limitations, Conditions & Non-Claims

- **Time acceleration condition (`v2`):** Videos in `v2` are `30x` time-accelerated; frame-to-frame motion kinetics do not represent unscaled physical transport speed or live webcam latency.
- **No individual-particle tracking ground truth:** Barchan dune videos capture aggregate bedform evolution and lack per-frame, per-particle object tracking annotations; they must **NOT** be used to report individual-particle IDF1, MOTA, or HOTA metrics.
- **Anti-leakage rule:** Always split atomically at whole-video level (`barchan:{dataset_key}:{mp4_stem}`).
- Binary downloads remain `BLOCKED_BY_EXTERNAL_INPUT` unless manually downloaded by an operator in a browser.
