import type { FrameMimeType } from './frameScheduler.js';

export const LIVE_FRAME_SCHEMA_VERSION = 'live.frame.v1' as const;
export const MAX_LIVE_FRAME_HEADER_BYTES = 8 * 1024;
export const MAX_LIVE_FRAME_PACKET_BYTES = 2 * 1024 * 1024;

export interface LiveFrameHeaderV1 {
  schema_version: typeof LIVE_FRAME_SCHEMA_VERSION;
  session_id: string;
  stream_id: string;
  seq: number;
  capture_ts_ms: number;
  monotonic_ms: number;
  device_id: string | null;
  camera_label: string;
  width: number;
  height: number;
  rotation_deg: 0 | 90 | 180 | 270;
  mime_type: FrameMimeType;
  task_pack_id: string;
  task_pack_version: string;
  calibration_profile_id: string | null;
  client_quality_hint?: {
    mean_luminance: number;
    sharpness_var: number;
  };
}

const ALLOWED_MIMES = new Set<FrameMimeType>(['image/jpeg', 'image/webp', 'image/png']);
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function assertValidFrameHeader(header: LiveFrameHeaderV1): void {
  if (header.schema_version !== LIVE_FRAME_SCHEMA_VERSION) {
    throw new Error(`Unsupported frame schema_version: ${String(header.schema_version)}`);
  }
  if (!header.session_id || !header.stream_id || !header.task_pack_id) {
    throw new Error('Frame header missing required session_id, stream_id, or task_pack_id');
  }
  if (!Number.isInteger(header.seq) || header.seq < 0) {
    throw new Error(`Invalid frame sequence number: ${String(header.seq)}`);
  }
  if (header.width <= 0 || header.height <= 0) {
    throw new Error(`Invalid frame dimensions: ${header.width}x${header.height}`);
  }
  if (!ALLOWED_MIMES.has(header.mime_type)) {
    throw new Error(`Unsupported frame mime_type: ${String(header.mime_type)}`);
  }
}

/**
 * Encodes a binary Media Plane packet matching `LIVE_EVENT_AND_STREAM_PROTOCOL.md`:
 * `[4 bytes uint32BE header_length][UTF-8 JSON header][raw frame bytes]`.
 */
export function encodeLiveFramePacket(
  header: LiveFrameHeaderV1,
  frameBytes: Uint8Array
): Uint8Array {
  assertValidFrameHeader(header);
  if (frameBytes.byteLength === 0) {
    throw new Error('Frame payload must be non-empty');
  }
  const headerBytes = textEncoder.encode(JSON.stringify(header));
  if (headerBytes.byteLength === 0 || headerBytes.byteLength > MAX_LIVE_FRAME_HEADER_BYTES) {
    throw new Error(
      `Frame header size ${headerBytes.byteLength} exceeds max ${MAX_LIVE_FRAME_HEADER_BYTES} bytes`
    );
  }
  const totalBytes = 4 + headerBytes.byteLength + frameBytes.byteLength;
  if (totalBytes > MAX_LIVE_FRAME_PACKET_BYTES) {
    throw new Error(
      `Binary packet size ${totalBytes} exceeds max ${MAX_LIVE_FRAME_PACKET_BYTES} bytes`
    );
  }

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, headerBytes.byteLength, false);
  out.set(headerBytes, 4);
  out.set(frameBytes, 4 + headerBytes.byteLength);
  return out;
}

export function decodeLiveFramePacket(packet: Uint8Array): {
  header: LiveFrameHeaderV1;
  frameBytes: Uint8Array;
} {
  if (packet.byteLength < 5) {
    throw new Error(`Truncated binary live frame packet (${packet.byteLength} bytes)`);
  }
  if (packet.byteLength > MAX_LIVE_FRAME_PACKET_BYTES) {
    throw new Error(
      `Binary live frame packet ${packet.byteLength} exceeds ${MAX_LIVE_FRAME_PACKET_BYTES} bytes`
    );
  }

  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  const headerLen = view.getUint32(0, false);
  if (headerLen === 0 || headerLen > MAX_LIVE_FRAME_HEADER_BYTES) {
    throw new Error(`Invalid binary frame header length: ${headerLen}`);
  }
  if (4 + headerLen >= packet.byteLength) {
    throw new Error(
      `Malformed packet: header length ${headerLen} leaves no frame payload for packet length ${packet.byteLength}`
    );
  }

  const headerSlice = packet.subarray(4, 4 + headerLen);
  const parsed = JSON.parse(textDecoder.decode(headerSlice)) as LiveFrameHeaderV1;
  assertValidFrameHeader(parsed);

  const frameBytes = packet.subarray(4 + headerLen);
  return { header: parsed, frameBytes };
}
