# P36 Research & Engineering Design — Object Detection & Instance-Segmentation (`§6.6`)

## 1. Compact Detection & Instance-Segmentation Selection (`§6.6.1`)

Evaluated local-first, `$0`-budget, commercially permissive candidates targeting Apple Silicon M5 (16 GB unified memory) and CPU-only CI runners:

| Candidate Architecture / Package | Licence | Input Resolution & Layout | Small-Object & Dense Scene Behaviour | Train Memory / Runtime (M5 + CI CPU) | ONNX Export & Inference Parity | Decision |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`compact_grid_detector_onnx` (NumPy + OpenCV Conv2D anchor-free grid)** | Project-owned / MIT-BSD deps | `(1, 3, 128, 128)` RGB unit `[0,1]` -> `16x16` grid | `8 px` cell stride handles separated & medium-small particles; NMS merges overlaps | `< 80 MB` peak RSS, trains in `< 1s` on CPU without PyTorch | Pure opset-13 `Conv -> Relu -> Transpose` ONNX graph + single shared `decode_grid_detector_outputs` (`<= 1e-4` parity) | **Selected (Default P36 Detector)** |
| **`compact_unet_instance_seg_onnx` (NumPy + OpenCV Encoder-Decoder + Watershed)** | Project-owned / MIT-BSD deps | `(1, 3, 128, 128)` RGB unit -> `(1, 1+C, 64, 64)` mask logits + distance-transform watershed | Preserves pixel boundaries & separates touching particles via watershed markers | `< 110 MB` peak RSS, deterministic CPU execution | Pure opset-13 `Conv -> Relu -> MaxPool -> Resize` ONNX graph + single shared `decode_instance_seg_outputs` | **Selected (Default P36 Instance Segmenter)** |
| **Torchvision SSDlite MobileNetV3 / Mask R-CNN (`[train]` optional)** | `BSD-3-Clause` | `(1, 3, 320, 320)` / `(1, 3, 800, 800)` | Higher capacity with pretrained COCO backbones, but requires local weights + PyTorch | `~450–1800 MB` RAM; Mask R-CNN heavy for CPU CI | Requires optional `[train]` deps & verified local weights | **Optional offline research path (never auto-downloaded)** |
| **`ultralytics` YOLOv8 / YOLO11** | `AGPL-3.0` / Enterprise licence | Multi-scale FPN | Strong dense small-object detector, but copyleft viral licence | High dependency footprint | Blocked by ADR-005 / `task-packs.validator.ts` commercial licence policy | **Rejected (`LICENCE_POLICY_VIOLATION`)** |

## 2. Scientific & Evaluation Integrity Rules (`§6.6.2`–`§6.6.5`)

- **Shared Spatial Augmentations:** Horizontal flips and bounded photometric jitter applied on the `train` split only (`augment_spatial_sample_train_only`), synchronously updating bounding boxes (`x -> W - x - w`) and polygon/mask vertices (`x -> W - x`).
- **True Pixel Mask Evaluation (`§6.6.3`):** Instance segmentation evaluation rasterizes ground-truth polygons/masks onto `(H, W)` binary instance masks and computes exact pixel `intersection / union` matched one-to-one against predicted instance masks (`mask_iou_method: "pixel_intersection_over_union"`). Bounding-box IoU is never substituted for mask IoU.
- **Explicit Unsupported Tasks (`§6.6.5`):** Only `classification`, `quality`, `detection`, and `segmentation` are trainable in `P36`. `regression` (`landmark`) datasets remain visibly marked unsupported (`UNSUPPORTED_TASK_ANNOTATION_COMBINATION`).
