import type { LiveResultEnvelopeV1Contract } from '@camera-intel/api-contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  MOBILE_LIVE_PACK_OPTIONS,
  MobileLiveStreamPanel
} from '../src/devices/MobileLiveStreamPanel.js';
import {
  LiveStreamClient,
  type LiveWsLike,
  buildLiveWsUrl,
  encodeLiveFramePacket,
  mapLiveResultToUiOverlay
} from '../src/live/liveStreamClient.js';

class MockWebSocket implements LiveWsLike {
  static instances: MockWebSocket[] = [];
  readyState = 0; // CONNECTING
  binaryType: BinaryType = 'arraybuffer';
  sent: Array<string | ArrayBufferLike | Blob | ArrayBufferView> = [];
  closedWith: { code?: number; reason?: string } | null = null;
  private readonly listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(public readonly url: string) {
    MockWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  send(data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
    this.readyState = 3; // CLOSED
  }

  emitOpen(): void {
    this.readyState = 1; // OPEN
    this.dispatch('open', {});
  }

  emitMessage(data: unknown): void {
    this.dispatch('message', { data });
  }

  emitClose(code: number, reason = ''): void {
    this.readyState = 3;
    this.dispatch('close', { code, reason });
  }

  private dispatch(type: string, payload: unknown): void {
    for (const listener of Array.from(this.listeners.get(type) ?? [])) {
      listener(payload);
    }
  }
}

function makeSampleResult(
  overrides: Partial<LiveResultEnvelopeV1Contract> = {}
): LiveResultEnvelopeV1Contract {
  return {
    schema_version: 'live.result.v1',
    session_id: 'lsn_1',
    event_seq: 100_001,
    frame_seq: 4,
    capture_ts_ms: 1_765_800_000_000,
    completed_ts_ms: 1_765_800_000_080,
    task_pack_id: 'particle-inspection',
    task_pack_version: '1.0.0',
    model_version: 'classical-particle-v1',
    coordinate_space: 'planar_mm',
    calibration_profile_id: 'cal_1',
    evidence_taxonomy: 'calibrated_physical',
    quality_flags: [],
    abstained: false,
    abstention_reasons: [],
    current_frame: {
      detection_count: 2,
      detections: [
        {
          track_id: 7,
          track_state: 'active',
          class_label: 'grain',
          confidence: 0.91,
          confidence_basis: 'calibrated_score',
          bbox_norm: [0.1, 0.2, 0.15, 0.2],
          measurements: {
            area_px: 340,
            area_mm2: 12.4,
            diameter_mm: 3.97,
            unit: 'mm2',
            uncertainty: 0.11
          }
        },
        {
          track_id: null,
          track_state: 'tentative',
          class_label: 'foreign_fiber',
          confidence: 0.62,
          confidence_basis: 'heuristic_score',
          bbox_norm: [0.5, 0.4, 0.1, 0.1],
          measurements: {
            area_px: 120,
            area_mm2: null,
            diameter_mm: null,
            unit: 'px2',
            uncertainty: null
          }
        }
      ]
    },
    session_aggregate: {
      active_tracks: 1,
      tentative_tracks: 1,
      lost_tracks: 0,
      unique_session_count: 1,
      counting_semantics: 'stationary_bench',
      repeated_observations: 3,
      rolling_inference_fps: 4.5,
      latency_p50_ms: 34.2,
      tracking_degraded: false,
      degradation_reasons: []
    },
    timings_ms: {
      decode: 4,
      preprocess: 5,
      inference: 18,
      postprocess: 3,
      worker_total: 30
    },
    ...overrides
  };
}

describe('Phase 11 Mobile-to-Workstation Live Streaming (P52)', () => {
  it('builds ws/wss URLs, encodes live.frame.v1 binary packets, and maps worker results to UI overlays', () => {
    expect(
      buildLiveWsUrl(
        '/api/v1/live-sessions/lsn_1/media/ws?ticket=tok',
        'http://localhost:5173/live'
      )
    ).toBe('ws://localhost:5173/api/v1/live-sessions/lsn_1/media/ws?ticket=tok');
    expect(
      buildLiveWsUrl('/api/v1/live-sessions/lsn_1/events/ws?after_seq=2', 'https://lan.local/app')
    ).toBe('wss://lan.local/api/v1/live-sessions/lsn_1/events/ws?after_seq=2');

    const payloadBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const packet = encodeLiveFramePacket(
      {
        schema_version: 'live.frame.v1',
        session_id: 'lsn_1',
        stream_id: 'mob_1',
        seq: 1,
        capture_ts_ms: 1000,
        monotonic_ms: 50,
        device_id: 'dev_1',
        camera_label: 'Phone Rear',
        width: 640,
        height: 480,
        rotation_deg: 0,
        mime_type: 'image/jpeg',
        task_pack_id: 'particle-inspection',
        task_pack_version: '1.0.0',
        calibration_profile_id: null
      },
      payloadBytes
    );

    const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
    const headerLen = view.getUint32(0, false);
    const parsedHeader = JSON.parse(
      new TextDecoder().decode(packet.subarray(4, 4 + headerLen))
    ) as {
      schema_version: string;
      seq: number;
      device_id: string | null;
    };
    expect(parsedHeader.schema_version).toBe('live.frame.v1');
    expect(parsedHeader.seq).toBe(1);
    expect(parsedHeader.device_id).toBe('dev_1');
    expect(Array.from(packet.subarray(4 + headerLen))).toEqual(Array.from(payloadBytes));

    const mapped = mapLiveResultToUiOverlay(makeSampleResult(), { e2eLatencyMs: 41.6 });
    expect(mapped.detections).toHaveLength(2);
    expect(mapped.detections[0]?.confidenceKind).toBe('calibrated');
    expect(mapped.detections[0]?.category).toBe('primary');
    expect(mapped.detections[1]?.trackId).toBe('det_1');
    expect(mapped.detections[1]?.category).toBe('foreign');
    expect(mapped.telemetryPatch.coordinateSpace).toBe('planar_mm');
    expect(mapped.telemetryPatch.uncertaintyMm).toBe(0.11);
    expect(mapped.telemetryPatch.sourceMode).toBe('live_worker_stream');
  });

  it('tracks persisted afterSeq separately from transient results, reconnects on 1006, and stops permanently on 4003/4008', async () => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    const revokedSpy = vi.fn();
    const expiredSpy = vi.fn();
    const ackSpy = vi.fn();
    const resultSpy = vi.fn();
    const refreshTicket = vi.fn(async () => 'ticket_refreshed');

    try {
      const client = new LiveStreamClient({
        sessionId: 'lsn_mob_1',
        streamToken: 'ticket_initial',
        baseHref: 'http://localhost:5173',
        WebSocketImpl: MockWebSocket,
        baseReconnectDelayMs: 50,
        refreshTicket,
        onFrameAck: ackSpy,
        onFrameResult: resultSpy,
        onDeviceRevoked: revokedSpy,
        onSessionExpired: expiredSpy
      });

      client.connect();
      expect(MockWebSocket.instances).toHaveLength(2);
      const eventsWs = MockWebSocket.instances[0]!;
      const mediaWs = MockWebSocket.instances[1]!;
      expect(eventsWs.url).toContain('/events/ws?after_seq=0&ticket=ticket_initial');
      expect(mediaWs.url).toContain('/media/ws?ticket=ticket_initial');

      eventsWs.emitOpen();
      mediaWs.emitOpen();

      // Send binary frame and receive ACK + transient live.frame_result
      const ok = client.sendFrame(
        {
          schema_version: 'live.frame.v1',
          session_id: 'lsn_mob_1',
          stream_id: 'mob_1',
          seq: 4,
          capture_ts_ms: Date.now(),
          monotonic_ms: 100,
          device_id: 'dev_1',
          camera_label: 'Phone',
          width: 320,
          height: 240,
          rotation_deg: 0,
          mime_type: 'image/jpeg',
          task_pack_id: 'particle-inspection',
          task_pack_version: '1.0.0',
          calibration_profile_id: null
        },
        new Uint8Array([1, 2, 3, 4])
      );
      expect(ok).toBe(true);
      expect(mediaWs.sent).toHaveLength(1);

      mediaWs.emitMessage(
        JSON.stringify({
          type: 'frame_ack',
          seq: 4,
          accepted: true,
          dropped_superseded: 0,
          worker_queue_depth: 0,
          server_rx_ms: Date.now()
        })
      );
      expect(ackSpy).toHaveBeenCalledTimes(1);

      // Persisted DB event updates afterSeq to 2; transient lrt_* result must NOT jump afterSeq to 100001
      eventsWs.emitMessage(
        JSON.stringify({
          id: 'lse_db_2',
          session_id: 'lsn_mob_1',
          event_seq: 2,
          event_type: 'session.state',
          severity: 'info',
          payload: { status: 'running' },
          occurred_at: new Date().toISOString()
        })
      );
      eventsWs.emitMessage(
        JSON.stringify({
          id: 'lrt_lsn_mob_1_4_1',
          session_id: 'lsn_mob_1',
          event_seq: 100_001,
          event_type: 'live.frame_result',
          severity: 'info',
          payload: makeSampleResult(),
          occurred_at: new Date().toISOString()
        })
      );
      expect(client.afterSeq).toBe(2);
      expect(resultSpy).toHaveBeenCalledTimes(1);

      // 4009 on media WS pauses media without closing events WS
      mediaWs.emitClose(4009, 'SESSION_NOT_ACTIVE');
      expect(eventsWs.readyState).toBe(1);

      // Transient 1006 triggers backoff reconnect with refreshed ticket and after_seq=2
      eventsWs.emitClose(1006, 'Network drop');
      expect(client.state.reconnecting).toBe(true);
      await vi.advanceTimersByTimeAsync(60);
      expect(refreshTicket).toHaveBeenCalledTimes(1);
      expect(MockWebSocket.instances).toHaveLength(4);
      const reconnectedEventsWs = MockWebSocket.instances[2]!;
      const reconnectedMediaWs = MockWebSocket.instances[3]!;
      expect(reconnectedEventsWs.url).toContain('after_seq=2&ticket=ticket_refreshed');
      expect(reconnectedMediaWs.url).toContain('ticket=ticket_refreshed');

      // 4003 DEVICE_REVOKED closes everything permanently with NO reconnect attempts
      reconnectedEventsWs.emitOpen();
      reconnectedMediaWs.emitOpen();
      reconnectedMediaWs.emitClose(4003, 'DEVICE_REVOKED');
      expect(revokedSpy).toHaveBeenCalledWith('DEVICE_REVOKED');
      expect(reconnectedEventsWs.closedWith?.code).toBe(1000);
      await vi.advanceTimersByTimeAsync(5000);
      expect(MockWebSocket.instances).toHaveLength(4);

      // Separate client tests 4008 SESSION_EXPIRED permanent stop
      const expClient = new LiveStreamClient({
        sessionId: 'lsn_mob_2',
        streamToken: 'ticket_2',
        baseHref: 'http://localhost:5173',
        WebSocketImpl: MockWebSocket,
        onSessionExpired: expiredSpy
      });
      expClient.connect();
      const expEvents = MockWebSocket.instances[4]!;
      expEvents.emitClose(4008, 'SESSION_EXPIRED');
      expect(expiredSpy).toHaveBeenCalledWith('SESSION_EXPIRED');
      await vi.advanceTimersByTimeAsync(5000);
      expect(MockWebSocket.instances).toHaveLength(6);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders MobileLiveStreamPanel SSR with explicit camera consent button and privacy disclosure', () => {
    const html = renderToStaticMarkup(
      <MobileLiveStreamPanel
        workspaceId="ws_1"
        projectId="prj_1"
        deviceId="dev_phone_1"
        deviceLabel="Field Phone S24"
        deviceToken="devtok_test"
      />
    );
    expect(html).toContain('Start Mobile Camera');
    expect(html).toContain('Privacy notice:');
    expect(html).toContain('Mobile live task pack');
    expect(html).toContain('Mobile target FPS');
    expect(html).toContain('Mobile camera lens');
    for (const packOpt of MOBILE_LIVE_PACK_OPTIONS) {
      expect(packOpt.version).toBe('0.1.0');
    }
  });
});
