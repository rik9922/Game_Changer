import { describe, expect, it, vi } from 'vitest';
import {
  analyzeImageQuality,
  buildCaptureFilename,
  classifyCameraError,
  inspectActiveTrackCapabilities,
  selectPreferredVideoMimeType,
  stopMediaStream
} from '../src/camera/camera-utils.js';

function createSolidFrame(width: number, height: number, r: number, g: number, b: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  }
  return { width, height, data };
}

function createCheckerboardFrame(width: number, height: number, low = 40, high = 210) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const val = (x + y) % 2 === 0 ? high : low;
      const offset = (y * width + x) * 4;
      data[offset] = val;
      data[offset + 1] = val;
      data[offset + 2] = val;
      data[offset + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('P05 web camera utilities', () => {
  it('classifies camera permission, hardware, constraint, and insecure-origin errors', () => {
    expect(classifyCameraError(new Error('anything'), false).code).toBe('INSECURE_CONTEXT');
    expect(classifyCameraError({ name: 'NotAllowedError' }, true).code).toBe('PERMISSION_DENIED');
    expect(classifyCameraError({ name: 'NotFoundError' }, true).code).toBe('NO_CAMERA_FOUND');
    expect(classifyCameraError({ name: 'NotReadableError' }, true).code).toBe('CAMERA_BUSY');
    expect(classifyCameraError({ name: 'OverconstrainedError' }, true).code).toBe(
      'CONSTRAINTS_UNSUPPORTED'
    );
    expect(classifyCameraError({ name: 'SecurityError' }, true).code).toBe('SECURITY_ERROR');
    expect(classifyCameraError(new Error('Driver failure'), true).code).toBe('CAMERA_UNAVAILABLE');
  });

  it('negotiates preferred MediaRecorder video MIME types safely', () => {
    expect(
      selectPreferredVideoMimeType(
        (mime) => mime === 'video/webm;codecs=vp8' || mime === 'video/mp4'
      )
    ).toEqual({
      recorderMimeType: 'video/webm;codecs=vp8',
      normalizedMimeType: 'video/webm'
    });

    expect(selectPreferredVideoMimeType((mime) => mime === 'video/mp4')).toEqual({
      recorderMimeType: 'video/mp4',
      normalizedMimeType: 'video/mp4'
    });

    expect(selectPreferredVideoMimeType(() => false)).toBeNull();
  });

  it('stops every track in a MediaStream even if an earlier track throws', () => {
    const t1 = {
      stop: vi.fn(() => {
        throw new Error('track error');
      })
    };
    const t2 = { stop: vi.fn() };
    stopMediaStream({ getTracks: () => [t1, t2] });
    expect(t1.stop).toHaveBeenCalledTimes(1);
    expect(t2.stop).toHaveBeenCalledTimes(1);
  });

  it('reports blur, underexposure, overexposure, and low-resolution without mutating pixels', () => {
    const flatMid = createSolidFrame(640, 480, 128, 128, 128);
    const snapshotBefore = Uint8ClampedArray.from(flatMid.data);
    const flatReport = analyzeImageQuality(flatMid);
    expect(flatReport.warnings.map((w) => w.code)).toEqual(['blur']);
    expect(flatMid.data).toEqual(snapshotBefore);

    const darkReport = analyzeImageQuality(createSolidFrame(640, 480, 10, 10, 10));
    expect(darkReport.warnings.map((w) => w.code)).toContain('underexposed');

    const brightReport = analyzeImageQuality(createSolidFrame(640, 480, 252, 252, 252));
    expect(brightReport.warnings.map((w) => w.code)).toContain('overexposed');

    const lowResReport = analyzeImageQuality(createCheckerboardFrame(320, 240));
    expect(lowResReport.warnings.map((w) => w.code)).toEqual(['low_resolution']);

    const sharpReport = analyzeImageQuality(createCheckerboardFrame(640, 480));
    expect(sharpReport.warnings).toEqual([]);
    expect(sharpReport.sharpnessScore).toBeGreaterThan(45);
  });

  it('builds consistent filenames for captured stills and clips', () => {
    expect(buildCaptureFilename('image', 'image/png', '2026-12-07T18:00:00.000Z')).toBe(
      'capture-still-20261207T180000.png'
    );
    expect(buildCaptureFilename('video', 'video/webm;codecs=vp9', '2026-12-07T18:00:00.000Z')).toBe(
      'capture-clip-20261207T180000.webm'
    );
    expect(buildCaptureFilename('video', 'video/mp4', '2026-12-07T18:00:00.000Z')).toBe(
      'capture-clip-20261207T180000.mp4'
    );
  });

  it('probes track.getCapabilities honestly without fabricating unsupported controls', () => {
    const emptyCaps = inspectActiveTrackCapabilities({});
    expect(emptyCaps.capabilitiesExposed).toBe(false);
    expect(emptyCaps.supportedResolutions).toEqual([]);
    expect(emptyCaps.torchSupported).toBe(false);
    expect(emptyCaps.exposureModes).toEqual([]);
    expect(emptyCaps.focusModes).toEqual([]);

    const mobileTrackCaps = inspectActiveTrackCapabilities({
      getCapabilities: () => ({
        facingMode: ['user', 'environment'],
        width: { min: 320, max: 1920 },
        height: { min: 240, max: 1080 },
        torch: true,
        exposureMode: ['continuous', 'manual'],
        focusMode: ['continuous']
      }),
      getSettings: () => ({
        width: 1280,
        height: 720,
        frameRate: 29.97,
        facingMode: 'environment'
      })
    });
    expect(mobileTrackCaps.capabilitiesExposed).toBe(true);
    expect(mobileTrackCaps.facingModes).toEqual(['user', 'environment']);
    expect(mobileTrackCaps.supportedResolutions.map((r) => `${r.width}x${r.height}`)).toEqual([
      '640x480',
      '1280x720',
      '1920x1080'
    ]);
    expect(mobileTrackCaps.torchSupported).toBe(true);
    expect(mobileTrackCaps.exposureModes).toEqual(['continuous', 'manual']);
    expect(mobileTrackCaps.focusModes).toEqual(['continuous']);
    expect(mobileTrackCaps.settings).toEqual({
      width: 1280,
      height: 720,
      frameRate: 30,
      facingMode: 'environment'
    });
  });
});
