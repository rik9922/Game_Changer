# POC-03 — Particle and Foreign-Material Intelligence

**ID:** CIA-POC-03  
**Priority:** P0 / flagship scientific experiment  
**Goal:** Determine whether existing phone/laptop cameras can reliably count visible particles, segment them, classify a defined foreign-particle class and estimate image-space size distributions under controlled conditions.

## 1. Narrow the first scientific claim

Do not begin with “identify every substance in any pile of sand.” The first test is a constrained visual inspection problem:

- Sample type: one selected dry granular material.
- Target: count visible grains/objects in a defined field of view.
- Foreign object: one visually distinguishable rice grain or other preselected object class.
- Output: visible object count, foreign-object detections, segmentation masks and 2D image-space size/shape statistics.

Chemical composition, mineral identity, moisture, density and hidden/occluded particle detection are out of scope unless supported by additional sensing or validated methods.

## 2. Competing methods

### Method A — Classical CV baseline

- Controlled lighting and matte contrasting background.
- White balance/exposure lock where available.
- Grayscale/colour-space conversion.
- Background normalization.
- Thresholding and adaptive thresholding.
- Morphology and connected-component analysis.
- Distance transform/watershed for touching objects.
- Shape, colour and texture descriptors.

### Method B — Learned segmentation

- Compact instance-segmentation or detection model.
- Transfer learning only after baseline and labelled dataset exist.
- Evaluate model weights and training dataset licences independently.

### Method C — Hybrid

- Classical preprocessing and candidate separation.
- Learned classifier/segmenter for ambiguous candidates.
- Human review for low-confidence/overlapping objects.

## 3. Dataset strategy

- Capture original samples using phone cameras under controlled conditions.
- Capture multiple backgrounds, lighting levels, camera distances and material batches.
- Create ground truth by manually counting a small field of view and/or using sieve/physical separation for reference samples.
- Create synthetic particle scenes with known masks/counts for algorithm debugging.
- Keep synthetic and real-world test sets separate.
- Do not train/test on near-duplicate frames from the same recording split across partitions.
- Record sample provenance and all licence/consent information.

## 4. Experimental protocol

1. Select one material and one foreign object.
2. Define sample tray, field-of-view boundary and lighting.
3. Capture at least three independent material batches.
4. Capture repeat images at fixed and varied distances/angles.
5. Annotate object instances and foreign-object labels.
6. Split by physical sample/batch, not random adjacent frames.
7. Implement classical CV baseline first.
8. Compare learned approach only if baseline fails target conditions.
9. Test on a held-out batch and a second device.
10. Record failure cases: overlap, shadow, transparent/translucent, same-colour particles, dust, motion and out-of-focus capture.

## 5. Metrics

- Count absolute error: `abs(predicted_count - reference_count)`.
- Count relative error where reference count is nonzero.
- Exact-count rate by image/sample.
- Detection precision, recall and F1.
- Instance mask IoU/AP where applicable.
- Foreign-object sensitivity and false positives per image.
- Uncertain/abstained fraction.
- Processing time and peak memory.
- Stratified metrics by lighting, device, distance and overlap level.

## 6. Proposed initial acceptance gates

These are target gates for the controlled demonstrator, not assumed performance:

- At least 90% exact foreign-object detection recall on the predeclared held-out controlled set, with false positives separately reported.
- Median absolute count error no greater than 5% on samples meeting capture-quality requirements.
- At least 95% of test images either produce a valid result or explicitly abstain with a reason; silent invalid results are failures.
- Repeated captures of the same static sample show bounded count variance.
- The complete method, calibration and reference-count protocol are documented.

If the target is not met, report the measured result and narrow the operating envelope. Do not tune on the final test set.

## 7. Important limitations

- A single 2D image cannot reveal particles fully hidden beneath others.
- Similar colour/texture particles may not be distinguishable.
- Pixel dimensions are not physical dimensions without scale calibration.
- One visible rice grain among a large quantity is a rare-event detection problem; report false-positive rate and test volume.
- Grain count is not mass, purity by mass or chemical composition.

## 8. Deliverables

- Versioned sample/capture protocol.
- Initial real and synthetic datasets with provenance.
- Annotation guide and ground truth records.
- OpenCV baseline implementation.
- Optional model benchmark.
- Evaluation report and failure gallery.
- Go/no-go decision for the first Particle Task Pack.
