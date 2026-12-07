# POC-02 — Wireless Device Connectivity and Media Transfer

**ID:** CIA-POC-02  
**Priority:** P0  
**Goal:** Establish dependable phone-to-laptop and multi-client communication on a local network, with an honest boundary between LAN functionality and global relay functionality.

## 1. Hypothesis

A phone and laptop on the same Wi-Fi network can pair securely and transfer images/video to the local node. WebRTC can be evaluated for low-latency live streaming, but basic capture and upload must not depend on WebRTC.

## 2. Architecture under test

- QR code contains short-lived pairing URL/token, not permanent credentials.
- Laptop local node hosts pairing endpoint.
- Phone opens HTTPS local origin and explicitly approves pairing.
- Upload path uses HTTPS multipart/chunked upload with resumable session metadata.
- WebSocket carries status/progress events.
- WebRTC is an optional experiment for live camera stream/data channel.

## 3. Test topology

- MacBook as local node.
- Two mobile devices if available.
- One Wi-Fi access point.
- Same subnet first; later test guest/client isolation and different subnets if available.
- No internet connection for the core LAN test.

## 4. Test cases

1. Pair phone by QR code.
2. Expire and replay pairing token; replay must fail.
3. Transfer 100 still images and compare hashes.
4. Transfer short video files with interruption and resume.
5. Two phones upload concurrently; server applies backpressure.
6. Disconnect/reconnect Wi-Fi during transfer.
7. WebSocket reconnect and state reconciliation.
8. WebRTC peer connection on same LAN.
9. WebRTC connection across separate networks if test access exists.
10. Test behavior when direct peer connection fails and TURN would be required.
11. Verify no upload occurs without user action.
12. Verify one workspace cannot access another workspace's assets.

## 5. Measurements

- Pairing completion time.
- Transfer throughput and failure rate.
- Resume correctness and hash match.
- Concurrent upload memory/CPU.
- WebSocket reconnect time.
- WebRTC setup time, latency, dropped frames and disconnects.
- Network and TLS failure diagnostics.

## 6. Acceptance criteria

- LAN pairing and image upload work without internet.
- Pairing tokens are short-lived, one-time and scoped.
- Concurrent uploads are bounded and do not crash the local node.
- Interrupted file uploads can resume or safely restart.
- Uploaded bytes are verified by hash.
- WebRTC is not required for reliable still/video-file ingestion.
- Document exact network conditions where WebRTC succeeds/fails.
- No promise of global peer connectivity without STUN/TURN and reachable infrastructure.

## 7. Decision gate

Choose HTTP resumable transfer for reliable ingestion. Add WebRTC live streaming only if the latency/experience benefit is demonstrated and supported without introducing an unavoidable paid relay dependency for the target use case.

## 8. References

- https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API
- https://webrtc.org/getting-started/peer-connections
- https://developer.mozilla.org/en-US/docs/Web/API/WebSocket
