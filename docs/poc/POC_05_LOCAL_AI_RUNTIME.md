# POC-05 — Local AI Runtime, Scheduling and Resource Limits

**ID:** CIA-POC-05  
**Priority:** P0  
**Goal:** Prove that the target Mac can run the selected classical-CV and compact neural workloads locally without making the machine unstable or requiring paid compute.

## 1. Hypothesis

The MacBook Air M5 with 16 GB unified memory can support controlled image-processing and selected compact inference workloads locally, provided model size, concurrency, input resolution and queue depth are bounded. Training large models from scratch is not a target.

## 2. Candidate runtime matrix

- OpenCV CPU baseline.
- PyTorch CPU.
- PyTorch MPS.
- ONNX Runtime CPU and available CoreML execution provider.
- Core ML native inference for converted models where useful.
- MLX only for a specific later Apple-silicon workload; not required for initial CV.

## 3. Workloads

Use identical inputs and model weights for:

1. Image decode/resize/preprocessing.
2. Classical segmentation and connected components.
3. One compact object detector or segmenter.
4. Batch size 1 and small batches.
5. Different image resolutions.
6. Repeated inference over a short video sampled at fixed FPS.
7. Model load/unload and idle memory.
8. Concurrent API request while inference runs.

## 4. Experimental setup

- Record exact Mac model, chip, RAM, macOS version and power mode.
- Record exact Python and package versions.
- Test clean environments for Python 3.12, 3.13 and 3.14 where dependencies allow.
- Check MPS availability and operator coverage.
- Keep model and dataset files on local SSD.
- Monitor memory pressure, process RSS, CPU, GPU, temperature/thermal throttling indicators and elapsed time.

## 5. Metrics

- Model load time.
- Warm and cold inference latency.
- Throughput (images/second or frames/second).
- Peak memory/RSS and system memory pressure.
- CPU/MPS utilization where observable.
- Accuracy/parity against reference runtime.
- Crash/fallback rate.
- Energy/thermal behavior qualitatively and over sustained runs.
- API responsiveness during inference.

## 6. Scheduler design test

Implement one worker process with:

- Bounded queue.
- Maximum heavy concurrency initially set to one.
- Job lease and heartbeat.
- Cancellation and timeout.
- Model cache with explicit unload/idle policy.
- CPU fallback if MPS is unavailable or an operator fails.
- Input-size limits and video frame sampling.
- Metrics and structured logs.

## 7. Acceptance criteria

- All baseline CV tasks complete without cloud access.
- At least one selected compact model runs locally on CPU and/or MPS with documented accuracy and latency.
- MPS availability is checked at runtime, not assumed.
- Unsupported operations fall back safely or fail with a useful error.
- Worker crash does not corrupt job state or original media.
- Queue remains bounded under load.
- System remains usable during one heavy inference job.
- Peak memory and sustained performance are documented; no unmeasured claim of real-time capacity.

## 8. Model selection rules

- Prefer models with clear commercial-use rights and documented provenance.
- Benchmark accuracy before speed optimization.
- Use transfer learning/parameter-efficient adaptation before full training.
- Quantize only after measuring accuracy impact.
- Export to ONNX/Core ML only when runtime performance or portability justifies it.
- Keep model manifest and runtime requirements separate from Task Pack business logic.

## 9. Deliverables

- Reproducible environment lockfiles.
- Benchmark harness and raw results.
- Worker/scheduler prototype.
- Model licence and provenance record.
- Runtime decision report.
- Safe default resource profile for 16 GB hardware.
