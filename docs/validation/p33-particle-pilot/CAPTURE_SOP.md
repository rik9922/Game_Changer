# P33 Physical Sample Capture Standard Operating Procedure (`CAPTURE_SOP`)

**Protocol ID:** `p33.particle_tray.v1`  
**Revision:** `1.0`  
**Owner Approval Required:** Yes (prior to logging real physical captures as `P33`/`P34` pilot evidence)

---

## 1. Equipment & Environmental Setup

1. **Camera / Imaging Device:** Record device model, OS/browser or paired mobile ID (`device_id`), and lens identifier (rear main `1x` camera preferred on mobile; avoid ultra-wide distortion or digital zoom).
2. **Rigid Mounting:** Mount camera on a fixed stand/tripod vertically above the tray (`~90°` nadir, working distance `20–35 cm` constant per session, horizontal tilt `<= 2°`). Handheld captures without a co-planar scale/ChArUco reference must be tagged as uncalibrated (`pixel` only).
3. **Inspection Tray:** Flat, non-reflective matte background contrasting sharply with both host granular particles and foreign objects (matte dark charcoal/slate tray for light grains, or matte neutral white for dark grains). Avoid glossy acrylic trays that cast specular glare.
4. **Illumination:** Uniform diffused overhead lighting (softbox, ring light with diffuser, or shaded daylight bench). Avoid harsh point shadows that split single particles or create glare saturation clipping (`> 95%` channel saturation).
5. **Camera Controls & Settings:**
   - Capture resolution: native `>= 1280 × 720` (`4:3` or full sensor mode preferred).
   - File format: lossless PNG or maximum-quality JPEG without client-side beauty filters or computational sharpening.
   - Where browser/device APIs expose `focusMode` or `exposureMode`, lock focus onto the tray plane and keep exposure constant across a session; where browsers do not expose manual hardware controls (`CameraCapturePanel` hardware diagnostics), note `"browser-auto"` faithfully in session context.

---

## 2. Batch & Specimen Acquisition Procedure

1. **Assign Identifiers Before Capture:**
   - `batch_id`: physical source lot (e.g., `BATCH-QUARTZ-2026-01`).
   - `specimen_id`: unique dispensed sample tray preparation (e.g., `SPEC-001`). **Rule:** If a tray is photographed twice (e.g., slightly shifted lighting, second camera, or mobile + laptop comparison), BOTH captures **must** share the exact same `specimen_id` (and `acquisition_group_key`) so `train`/`val`/`test` splits never leak the same physical specimen across splits.
   - `scene_id`: fixed tray/lighting workstation configuration ID (e.g., `BENCH-A-DIFFUSED`).
   - `acquisition_protocol_id`: `p33.particle_tray.v1`.
2. **Disperse Sample Monolayer:** Pour weighed/counted dry sample onto the tray and gently shake laterally into a single-layer dispersion without piling (`15%–70%` tray occupancy).
3. **Seed Controlled Foreign Objects (if applicable):** Using tweezers per [`GROUND_TRUTH_AND_ANNOTATION_SPEC.md`](GROUND_TRUTH_AND_ANNOTATION_SPEC.md), place an exact known integer count of foreign objects before capturing.
4. **Optional Calibration Shot First (`P34` Handshake):** Capture the ChArUco board / Stage Micrometer / Certified Steel Reference Rule in the **exact** same tray focal plane without moving the tripod height.
5. **Capture & Record Metadata:**
   - Start a named Capture Session (`capture_session_id`) in Capture Studio or Paired Mobile Companion.
   - Enter `specimen_id`, `batch_id`, `scene_id`, `acquisition_protocol_id`, `sample_material`, `expected_particle_count`, and `expected_foreign_count`.
   - Verify quality gate feedback (blur, under/over-exposure, contrast) before confirming upload.
   - Capture **at least 2 repeat acquisitions per specimen** (e.g., primary angle + slight tray rotation/second device) keeping `specimen_id` identical, and store originals strictly unaltered (`state = 'ready'`, SHA-256 verified).
6. **Clean & Clear Tray:** Brush/vacuum tray completely between `specimen_id` runs so residual dust or foreign flecks do not carry over into the next count.
