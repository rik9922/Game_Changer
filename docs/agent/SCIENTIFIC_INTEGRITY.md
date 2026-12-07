# Scientific Integrity, Vision Limits and Measurement Rules

## 1. Evidence categories

Label outputs clearly as one of:
- **Observed:** directly present in source pixels or metadata.
- **Detected/segmented:** algorithmic interpretation of visible content.
- **Measured:** computed using a stated method and calibration.
- **Estimated:** model-derived approximation with stated uncertainty.
- **Inferred:** conclusion beyond direct observation; must state assumptions.
- **Unknown / insufficient evidence:** system cannot support a defensible result.

Never present an estimate or inference as a direct measurement.

## 2. Image limitations

- A single 2D image cannot reveal objects fully hidden by other objects.
- A standard RGB camera cannot establish chemical composition solely from appearance.
- Pixel size is not physical size without a valid scale/calibration and suitable geometry.
- A planar scale does not correct arbitrary depth variation or parallax.
- Perspective, lens distortion, blur, glare, shadows, occlusion and lighting can invalidate measurements.
- A model confidence score is not automatically a calibrated probability.
- A visually similar object is not proof of material identity.

The UI and reports must expose relevant limitations rather than bury them in documentation.

## 3. Measurement requirements

Every physical measurement must specify:
- Value and unit.
- Coordinate space (pixel, image-plane 2D, calibrated planar 2D, reconstructed 3D, etc.).
- Method and algorithm version.
- Calibration profile ID and validity, if used.
- Reference object/scale and its known uncertainty.
- Camera/device and capture geometry where relevant.
- Estimated uncertainty or a clear statement that uncertainty is unquantified.
- Quality flags and validity status.

If calibration is absent or invalid, return pixel-space measurements only or abstain. Do not silently invent a conversion factor.

## 4. Validation methodology

- Separate training, tuning and test data.
- Split by physical sample/batch/device/session where needed to prevent leakage.
- Keep synthetic and real-world validation results separate.
- Establish ground truth independently (manual count, calibrated reference, expert annotation, physical instrument).
- Report precision, recall, F1, IoU/AP or domain-appropriate metrics, not accuracy alone for imbalanced detection.
- Report false positives, false negatives, abstentions and failure conditions.
- Evaluate across lighting, distance, angle, background, camera and material variation.
- Include negative and out-of-scope examples.

## 5. Particle/material workflow boundaries

Initial particle POC is narrow: controlled dry granular material, visible grains, and one visually distinguishable foreign object.

Potential outputs:
- Visible grain count within a qualified image region.
- Instance detections/segmentations.
- 2D pixel geometry and calibrated planar size where apparatus permits.
- Image quality and overlap/occlusion warnings.

Do not claim:
- Count of hidden or occluded particles.
- Chemical/mineral composition from ordinary RGB appearance.
- Mass or purity by mass from a 2D image.
- Universal performance across all granular materials.

## 6. Medical and human-related domains

Initial medical-related work, if any, is research/quantification only and requires appropriate governance, privacy, consent, validated datasets and expert oversight. Do not provide clinical diagnosis or treatment recommendations.

Avoid face identification and sensitive-trait inference by default. For human pose/movement research, minimise captured identity information and define retention and access controls.
