# Section 10 Phase Completion Report — Phase `P48` (`Phase 7`: Camera Frame Scheduler & Bounded Ingestion Engine + `P47` Fixes)

- **Phase ID:** `P48` (Master Directive `Phase 7`: Camera Frame Scheduler & Bounded Ingestion Engine, plus `P47` bug fixes)
- **Status Classification:** **`READY_FOR_REVIEW`** *(only human project owner can mark `ACCEPTED`)*
- **Date:** 2026-12-15
- **Zero Regressions Enforced:** Preserved all `53` routes, all `data-testid` contracts, all backend API/DB/Python behaviour (`0` backend/DB/Python changes), and all automated tests (`P24` `camera-utils.test.ts` + full `P00`–`P47` baseline).

## 1. Delivered Behavior & Files Changed

### Verified `P47` Bug Fixes (`apps/web/src/live/LiveAnalysisStudioPage.tsx`)
1. Fixed missing-dependency `useEffect` interval inside `LiveWorkspacePage` using ref-backed `stepHarnessRef` + `[harnessLoopRunning]`, eliminating timer thrashing on every `1s` `elapsedSec` tick.
2. Fixed stale closure in `track.onended` via `elapsedSecRef.current`.
3. Replaced hardcoded `previewFps: 20` on camera start with real measured `previewFps` streamed from `CameraFrameScheduler` (`RollingFpsTracker`).
4. Added strict batch-only Task Pack enforcement in `LiveSetupPreflightPage`: selecting a batch-only pack (`calibration-check`) displays a warning banner and disables `Create & Enter Live Studio` (`disabled={!packCandidate}`).

### `P48` — Bounded Frame Scheduler & Binary Media Packet Codec
1. **[`frameScheduler.ts`](../../../apps/web/src/live/frameScheduler.ts):**
   - `BoundedFrameQueue`: enforces strict `maxInFlight = 1` and `maxQueue = 1` (`waitingSlot`) latest-frame-wins queueing; deterministically closes superseded, paused, errored, and post-stop `DisposableFrame` bitmaps in `try / finally`; tracks `receivedFrames`, `dispatchedFrames`, `completedFrames`, `failedFrames`, `droppedSuperseded`, `droppedIntervalThrottled`, `droppedQualityRejected`, `droppedTransportBusy`, `droppedPaused`, `droppedAfterStop`, `disposedResources`, and `lastCompletedSeq`.
   - `RollingFpsTracker`: computes sliding-window `previewFps`, `inferenceFps`, latency `p50`/`p95`, and `resultAgeMs`.
   - `CameraFrameScheduler`: uses `HTMLVideoElement.requestVideoFrameCallback` (`rvfc`) with deduplicated `requestAnimationFrame` fallback (`raf_fallback` guarded by `video.currentTime`), enforces `targetFps` cadence capping, binds `visibilitychange` (`hidden` -> pause + clear waiting slot) and `pagehide` (`stop()`), scales captures cleanly via `fitDimensionsWithinBounds` (`<= 640x480`), and cancels callbacks + closes bitmaps on `stop()`.
2. **[`liveFrameCodec.ts`](../../../apps/web/src/live/liveFrameCodec.ts):**
   - Implements binary `[uint32BE header_length][UTF-8 JSON header][frameBytes]` codec for `live.frame.v1` enforcing `<= 8 KiB` header size, `<= 2 MiB` total packet size, integer sequence validation, positive dimensions, and allowed MIME types (`image/jpeg`, `image/webp`, `image/png`).
3. **Live Studio Integration ([`LiveAnalysisStudioPage.tsx`](../../../apps/web/src/live/LiveAnalysisStudioPage.tsx)):**
   - Added local video device switcher (`enumerateDevices()` after explicit camera grant), Target FPS cap selector (`2 / 5 / 10 / 15 FPS`), explicit Slow-Worker Lag UI Harness control (`0 / 150 / 350 ms`), and real scheduler telemetry (`Scheduler Mode`, `Bitmaps Disposed`, `Interval Throttled`).
4. **Tests ([`phase7-frame-scheduler.test.ts`](../../../apps/web/test/phase7-frame-scheduler.test.ts)):**
   - Verified 60-frame slow-worker backpressure (`maxObservedInFlight === 1`, `maxObservedQueueDepth === 1`, `completedFrames + droppedSuperseded === 60`, `lastCompletedSeq === 60`, `60/60` resources disposed), consumer throw + `pause()`/`stop()` cleanup, `rVFC` throttling + visibility pause + `pagehide` callback cancellation, `rAF` `currentTime` dedup, binary codec bounds, and batch-only pack guard.

## 2. Section 10 Gate Classification

| Criterion | Status | Notes |
| :--- | :--- | :--- |
| Fixed 4 verified `P47` bugs (`useEffect` deps, `elapsedSecRef`, real `previewFps`, batch-only pack gate) | `PASS` | `phase7-frame-scheduler.test.ts` + TypeScript strict check |
| `BoundedFrameQueue` `maxQueue=1` latest-frame-wins + `0` leaked bitmaps under backpressure | `PASS` | `60/60` closed cleanly (`disposedResources === 60`) |
| `rVFC` + deduplicated `rAF` fallback + `visibilitychange` pause + `pagehide` teardown | `PASS` | Verified with mock `VideoWithRvfcLike`, `document`, and `window` events |
| Binary `live.frame.v1` codec (`8 KiB` header / `2 MiB` packet limits) | `PASS` | Round-trip & rejection tests green |
| Full `pnpm format && just check && just security-full` & headless Chrome bundle verification | `PASS` | Clean exit `0` |
| End-to-end live Python worker streaming (`POC-06`) & physical camera hardware soak | `NOT TESTED` | Python continuous live loop lands in `P49`; physical soak in `P57` |

## 3. Recommended Next Step

Upon owner review of `P48`, authorize **Phase 8 (`P49`) — Persistent Live Inference Vertical Slice (`POC-06`)** (`TaskPackManifestSchema.live` in `@camera-intel/api-contracts`, persistent worker stream loop sharing `pipeline.py`, and batch-parity tests on `baseline-inspection` & `particle-inspection`).
