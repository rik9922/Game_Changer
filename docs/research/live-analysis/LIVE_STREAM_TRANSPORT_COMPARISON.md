# Live Stream Transport Comparison (Part 4.4)

**Research Date:** 2026-12-15  
**Primary Sources:**
- MDN WebSocket API (binary `ArrayBuffer`): https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API
- MDN WebRTC API: https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API
- MDN WebTransport API: https://developer.mozilla.org/en-US/docs/Web/API/WebTransport_API
- Local Evidence: `POC-05` (`scripts/poc/live-analysis/run_poc05_transport_benchmark.mjs` via Fastify `5.3.2` + `@fastify/websocket 11.3.8`).

---

## 1. Three-Plane Architecture Separation (Mandatory Part 4.4 Principle)

1. **Control Plane (`HTTP REST + JSON Control WS`):** Create live session, configure Task Pack & resolution caps, pause, resume, stop, revoke device, hardware permission/error state transitions.
2. **Media Plane (`Dedicated Binary WebSocket Frame Stream`):** Strictly carries sampled compressed binary frames (`[uint32 header_len][JSON header: seq, capture_ts, device_id][JPEG/WebP bytes]`) plus tiny flow-control ACKs, strictly separate from Control/Event delivery so large frames never stall alerts or pause/stop commands.
3. **Event Plane (`JSON Sequenced Event WebSocket`):** Low-bandwidth structured detections, track IDs, rolling statistics, quality warnings, telemetry (`seq`, `result_age_ms`), and timeline milestones with `after_seq` catch-up (reusing `TransferEventHub` pattern).

---

## 2. Candidate Transport Comparison (Zero-Budget Local-First Evaluation)

| Candidate | Latency & Congestion Control | Browser Support (Chrome + Safari iOS/macOS) | `$0` Budget & LAN Auth Security | Worker Integration Complexity | Verdict |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **ACK-Paced Binary WebSocket (JPEG/WebP Frames)** | TCP head-of-line mitigated completely at application layer via **ACK-paced latest-frame-wins (`maxInFlight = 1`)**; `2.26 ms` loopback, `13.65 ms` LAN sim (`POC-05`). | **Universal** (`Chrome`, `Safari 7+`, `iOS Safari 7+`, `Firefox`). | Zero NAT/STUN/TURN required; reuses `mkcert` LAN TLS + existing Fastify `@fastify/websocket` (`11.3.8`) + `devtok_` / session auth; instant disconnect on `DELETE /devices/:id`. | **Low** — clean binary framing directly into Python worker `LatestFrameBuffer`; zero GOP/keyframe loss on drops. | **SELECTED** (Media & Event/Control Planes) |
| **WebRTC (`RTCPeerConnection` H.264/VP8 + DataChannel)** | UDP congestion control shines for continuous 30–60 FPS video; overkill for `2–15 FPS` sampled vision frames & complicates single-frame timestamps. | Supported, but iOS WebKit strictly prefers H.264 & fullscreen nuances; dual-stack ICE mDNS issues on some local Wi-Fi routers. | Host-only LAN ICE works `$0`, **but** strict enterprise/hotspot Wi-Fi often blocks UDP peer sockets, requiring a TURN server. | **High** — requires Python `aiortc`/FFmpeg RTP depacketizer + SDP/ICE signaling server + frame timestamp alignment. | **DEFERRED** (only consider if 30+ FPS smooth remote viewing becomes required & POC-05 proves WS insufficient on real phone) |
| **WebCodecs (`VideoEncoder`) over WS** | Smallest delta bitrate, **but** P/B-frame delta corruption occurs whenever our latest-frame-wins scheduler drops frames! | Supported (`Chrome 94+`, `iOS 16.4+`). | Zero extra cost. | **High** — requires keyframe forcing on every drop & stateful H.264 decoder per session. | **REJECTED** for sampled live CV; JPEG keyframes decouple every frame cleanly |
| **WebTransport (HTTP/3 QUIC)** | Unreliable datagrams avoid head-of-line blocking ideally. | Recently added in modern Safari 26.4+, Chrome desktop; older mobile browsers & proxies vary. | Requires HTTP/3 UDP TLS listener — **unsupported natively in Fastify 5 / Node HTTP/1.1–HTTP/2 stack** without external Caddy/nginx QUIC proxy. | **Very High** for Phase 1–2 single-node stack. | **DEFERRED** |

---

## 3. Measured `POC-05` Transport Results (`Fastify @fastify/websocket`, Apple M5)

| Scenario | Payload | Target Cadence | Network Simulation | Achieved FPS | Bandwidth | ACK RTT `p50 / p95` | Dropped (Latest-Wins) | Reconnect Recovery |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`loopback_480p_15fps`** | `46 KB` | `15 FPS` | `0 ms` RTT | `14.80 FPS` (`37/37`) | `5.58 Mbps` | `2.40 / 2.94 ms` | `0` | — |
| **`simulated_wifi_lan_480p_15fps`** | `46 KB` | `15 FPS` | `12 ms ± 4 ms` RTT | `14.80 FPS` (`37/37`) | `5.58 Mbps` | `14.16 / 17.27 ms` | `0` | — |
| **`simulated_degraded_wifi_540p_reconnect`** | `100 KB` | `15 FPS` | `55 ms ± 15 ms` RTT + hard drop at frame 12 | `14.80 FPS` (`37/37`) | `12.12 Mbps` | `62.24 / 69.90 ms` | `0` | **`4.07 ms`** |
| **`simulated_congested_wifi_540p_30fps_backpressure`** | `100 KB` | `30 FPS` | `75 ms ± 15 ms` RTT (`> 33 ms` tick) | **`14.40 FPS`** (`36/75`) | `11.80 Mbps` | `86.95 / 125.28 ms` | **`39` cleanly superseded** | — |

**Honesty Boundary:** Physical iPhone Safari & Android Chrome Wi-Fi transfer measurements remain **`BLOCKED_BY_EXTERNAL_INPUT`** until tested on physical LAN hardware in Phase 11 (`P52`).
