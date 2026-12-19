# `P61` Public Video Provenance & Qualification Report (`§10.2`)

- **Qualification Harness:** [`run_p61_video_live_qualification.py`](../../../../scripts/benchmarks/run_p61_video_live_qualification.py) (`qualify_public_videos`)
- **Output Record:** [`p61_qualification_metrics.json`](../../../../implementation/evidence/phase-61/p61_qualification_metrics.json) (`public_video_qualification`)
- **Updated Dataset Card:** [`BARCHAN_DUNE_VIDEOS.md`](../../datasets/DATASET_CARDS/BARCHAN_DUNE_VIDEOS.md)

---

## 1. Licensed Public Video Inventory & Blocker Status

| Dataset ID | Official DOI | Verified Licence | FAIR API Inventory | Sample Catalog SHA-256 Verified | Local Binary Status | Scientific Qualification & Constraints |
|---|---|---|---|---|---|---|
| `barchan_obstacles_v1` | `10.17632/8gs2jy37sf.1` | `CC BY 4.0` | `120` `video/mp4` files + `Data_exper.xlsx` | `Fig1_a.mp4` (`3,267,008` B), `Fig1_b.mp4` (`3,375,660` B), `Fig1_c.mp4` (`4,740,641` B) | **`BLOCKED_BY_EXTERNAL_INPUT`** (`HTTP 403 cf-mitigated: challenge`) | Aggregate barchan dune bedform tank video; lacks individual-particle frame-level tracking GT (`NOT_APPLICABLE_NO_FRAME_LEVEL_GT`) |
| `barchan_porous_barriers_v2` | `10.17632/2pv85njwpw.2` | `CC BY 4.0` | `84` `video/mp4` linksets + `Data_exper_.xlsx` | `Fig1_a.mp4` (`1,592,994` B), `Fig1_c.mp4` (`7,603,702` B), `Fig1_d.mp4` (`4,238,038` B) | **`BLOCKED_BY_EXTERNAL_INPUT`** (`HTTP 403 cf-mitigated: challenge`) | `30×` time-accelerated experimental tank video (`NOT_APPLICABLE_NO_FRAME_LEVEL_GT`); never use for unscaled kinetics or latency claims |

---

## 2. Compliance with Anti-Bot & No-Fake-GT Rules (`§10.7`)

1. **Zero anti-bot bypass:** Mendeley Data's `public-files` CDN returned `HTTP 403 cf-mitigated: challenge`. Automated fetchers stopped cleanly and recorded **`BLOCKED_BY_EXTERNAL_INPUT`** without attempting Cloudflare circumvention.
2. **Prepared manual ingestion & qualification workflow:** Both [`acquire_public_datasets.py`](../../../../scripts/datasets/acquire_public_datasets.py) (`--barchan1-local-zip`, `--barchan2-local-zip`) and [`run_p61_video_live_qualification.py`](../../../../scripts/benchmarks/run_p61_video_live_qualification.py) (`--public-video-path <file.mp4>` + automatic `data/external/barchan-v{1,2}/*.mp4` discovery) run [`probe_video()`](../../../../services/vision_worker/media_probe.py) (`ffprobe` container/codec verification) and bounded live/batch frame parity checks on locally supplied MP4s.
3. **Zero hallucinated tracking metrics:** When public videos lack per-object frame-level ground truth, `qualify_public_videos()` sets `tracking_metrics = "NOT_APPLICABLE_NO_FRAME_LEVEL_GT"` and refuses to invoke `evaluate_tracking_sequence()` (`ValueError` enforced in [`tracking_eval.py`](../../../../services/vision_worker/tracking_eval.py)).
