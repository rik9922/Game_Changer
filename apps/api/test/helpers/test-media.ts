import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Generates a compact, structurally valid RGB PNG passing Pillow & OpenCV decoding.
 * Varying `variantA` / `variantB` deterministically alters pixel values for distinct SHA-256s
 * while keeping small 1x1 PNGs under 90 bytes for multi-chunk unit tests.
 */
export function makeValidPngBuffer(
  variantA = 0x42,
  variantB = 0x10,
  dims?: { width?: number; height?: number; pattern?: 'gradient' | 'flat' | 'checker' }
): Buffer {
  const width = dims?.width ?? 1;
  const height = dims?.height ?? 1;
  const pattern = dims?.pattern ?? 'gradient';

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.writeUInt8(8, 8); // bit depth
  ihdr.writeUInt8(2, 9); // RGB
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  const rowStride = 1 + width * 3;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3;
      if (pattern === 'flat') {
        raw[px] = variantA & 0xff;
        raw[px + 1] = variantA & 0xff;
        raw[px + 2] = variantA & 0xff;
      } else if (pattern === 'checker') {
        const isBright = (Math.floor(x / 8) + Math.floor(y / 8)) % 2 === 0;
        const val = isBright ? 215 : 35;
        raw[px] = val;
        raw[px + 1] = val;
        raw[px + 2] = val;
      } else {
        raw[px] = (variantA + x * 7 + y * 3) & 0xff;
        raw[px + 1] = (variantB + y * 11) & 0xff;
        raw[px + 2] = ((variantA ^ variantB) + x + y) & 0xff;
      }
    }
  }

  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    PNG_SIG,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

/** PNG signature with invalid payload bytes: passes magic check, fails structural probe. */
export function makeCorruptPngBuffer(): Buffer {
  return Buffer.concat([PNG_SIG, Buffer.from('CORRUPT_NOT_A_VALID_IHDR_STREAM_0000', 'utf8')]);
}

/** Valid PNG header declaring 6000x5000 pixels (30 MP > 25 MP decompression bomb cap). */
export function makeDecompressionBombPngBuffer(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(6000, 0);
  ihdr.writeUInt32BE(5000, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(2, 9);
  return Buffer.concat([PNG_SIG, pngChunk('IHDR', ihdr), pngChunk('IEND', Buffer.alloc(0))]);
}

let cachedValidMp4: Buffer | null = null;

function resolveFfmpegBin(): string {
  for (const candidate of ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg']) {
    if (candidate === 'ffmpeg' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'ffmpeg';
}

/** Generates and caches a genuine 1-second 320x240 MP4 video via ffmpeg for structural probe tests. */
export function makeValidMp4Buffer(): Buffer {
  if (cachedValidMp4) {
    return Buffer.from(cachedValidMp4);
  }
  const tmpFile = path.join(os.tmpdir(), `camera-intel-test-${process.pid}.mp4`);
  try {
    execFileSync(
      resolveFfmpegBin(),
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=navy:s=320x240:d=1',
        '-c:v',
        'mpeg4',
        '-pix_fmt',
        'yuv420p',
        tmpFile
      ],
      { stdio: 'pipe', timeout: 10_000 }
    );
    cachedValidMp4 = fs.readFileSync(tmpFile);
    return Buffer.from(cachedValidMp4);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}
