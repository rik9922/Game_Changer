import { type ChangeEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ApiClientError,
  endCaptureSession,
  startCaptureSession,
  uploadProjectFile
} from '../lib/api.js';
import { ResumableUploadHttpError } from '../transfer/resumable-upload.js';
import {
  type CameraErrorInfo,
  type ImageQualityReport,
  MAX_VIDEO_DURATION_MS,
  analyzeImageQuality,
  buildCaptureFilename,
  checkCameraCapabilities,
  classifyCameraError,
  stopMediaStream
} from './camera-utils.js';

export interface CameraCapturePanelProps {
  projectId: string;
  deviceToken?: string;
  onAssetSaved: () => Promise<void> | void;
}

interface PendingCapture {
  kind: 'image' | 'video';
  blob: Blob;
  previewUrl: string;
  mimeType: string;
  width: number;
  height: number;
  durationMs: number;
  capturedAt: string;
  qualityReport: ImageQualityReport | null;
}

interface VideoDeviceOption {
  deviceId: string;
  label: string;
}

function formatDurationMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const secs = String(totalSeconds % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

function getErrorText(err: unknown): string {
  if (err instanceof ApiClientError || err instanceof ResumableUploadHttpError) {
    return `${err.message} (${err.code})`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return 'Unexpected error';
}

export function CameraCapturePanel({
  projectId,
  deviceToken,
  onAssetSaved
}: CameraCapturePanelProps) {
  const deviceSelectId = useId();
  const fallbackInputId = useId();

  const capabilities = checkCameraCapabilities();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureSessionIdRef = useRef<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingStartedAtRef = useRef<number>(0);
  const activeProjectIdRef = useRef<string>(projectId);

  const [cameraActive, setCameraActive] = useState(false);
  const [startingCamera, setStartingCamera] = useState(false);
  const [cameraError, setCameraError] = useState<CameraErrorInfo | null>(null);
  const [devices, setDevices] = useState<VideoDeviceOption[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [activeDeviceLabel, setActiveDeviceLabel] = useState<string>('');
  const [streamDimensions, setStreamDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);

  const [pendingCapture, setPendingCapture] = useState<PendingCapture | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ loaded: number; total: number } | null>(
    null
  );
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [interruptedUpload, setInterruptedUpload] = useState<{
    uploadId: string;
    file: File;
    captureSessionId?: string;
    width?: number;
    height?: number;
    durationMs?: number;
    capturedAt: string;
    metadata: Record<string, unknown>;
  } | null>(null);

  const clearRecordingTimer = useCallback(() => {
    if (recordingTimerRef.current !== null) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  }, []);

  const clearPendingCapture = useCallback(() => {
    setPendingCapture((prev) => {
      if (prev) {
        URL.revokeObjectURL(prev.previewUrl);
      }
      return null;
    });
  }, []);

  const stopCameraResources = useCallback(
    (endSession: boolean) => {
      clearRecordingTimer();
      const activeRecorder = recorderRef.current;
      if (activeRecorder && activeRecorder.state !== 'inactive') {
        try {
          activeRecorder.ondataavailable = null;
          activeRecorder.onstop = null;
          activeRecorder.onerror = null;
          activeRecorder.stop();
        } catch {
          // Best-effort cleanup
        }
      }
      recorderRef.current = null;
      recordedChunksRef.current = [];
      setIsRecording(false);
      setRecordingElapsedMs(0);

      stopMediaStream(streamRef.current);
      streamRef.current = null;
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setCameraActive(false);
      setStreamDimensions(null);
      setActiveDeviceLabel('');

      if (endSession && captureSessionIdRef.current) {
        const sessionToEnd = captureSessionIdRef.current;
        captureSessionIdRef.current = null;
        void endCaptureSession(sessionToEnd, {}, deviceToken).catch(() => undefined);
      }
    },
    [clearRecordingTimer, deviceToken]
  );

  // Release camera tracks and capture sessions on page hide or component unmount
  useEffect(() => {
    const handlePageHide = () => {
      stopCameraResources(true);
    };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      stopCameraResources(true);
      clearPendingCapture();
    };
  }, [clearPendingCapture, stopCameraResources]);

  // Stop active camera and discard staged capture when switching projects
  useEffect(() => {
    if (activeProjectIdRef.current !== projectId) {
      activeProjectIdRef.current = projectId;
      stopCameraResources(true);
      clearPendingCapture();
      setInterruptedUpload(null);
    }
  }, [clearPendingCapture, projectId, stopCameraResources]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return;
    }
    try {
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = allDevices
        .filter((device) => device.kind === 'videoinput')
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `Camera ${index + 1}`
        }));
      setDevices(videoInputs);
      const activeTrack = streamRef.current?.getVideoTracks()[0];
      const activeId = activeTrack?.getSettings().deviceId ?? '';
      if (activeId) {
        setSelectedDeviceId(activeId);
      } else if (videoInputs[0]?.deviceId) {
        setSelectedDeviceId((prev) => prev || videoInputs[0]!.deviceId);
      }
    } catch {
      // Ignore enumeration errors on browsers restricting device listing
    }
  }, []);

  const startCameraWithOptions = useCallback(
    async (opts: { targetDeviceId?: string; targetFacingMode: 'environment' | 'user' }) => {
      setCameraError(null);
      setSaveMessage(null);
      setSaveError(null);

      const currentCaps = checkCameraCapabilities();
      if (!currentCaps.isSecureContext) {
        setCameraError(classifyCameraError(null, false));
        return;
      }
      if (!currentCaps.hasGetUserMedia || !navigator.mediaDevices?.getUserMedia) {
        setCameraError({
          code: 'API_UNSUPPORTED',
          message: 'This browser does not expose MediaDevices.getUserMedia().',
          guidance: 'Use a current Safari or Chrome browser, or upload via the fallback picker.',
          canUseFallback: true
        });
        return;
      }

      setStartingCamera(true);
      stopCameraResources(false);

      const preferredConstraints: MediaStreamConstraints = opts.targetDeviceId
        ? {
            audio: false,
            video: {
              deviceId: { exact: opts.targetDeviceId },
              width: { ideal: 1920 },
              height: { ideal: 1080 }
            }
          }
        : {
            audio: false,
            video: {
              facingMode: { ideal: opts.targetFacingMode },
              width: { ideal: 1920 },
              height: { ideal: 1080 }
            }
          };

      let stream: MediaStream;
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia(preferredConstraints);
        } catch (err) {
          const classified = classifyCameraError(err, currentCaps.isSecureContext);
          if (classified.code === 'CONSTRAINTS_UNSUPPORTED') {
            stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
          } else {
            throw err;
          }
        }

        streamRef.current = stream;
        const track = stream.getVideoTracks()[0];
        const settings = track?.getSettings();
        setActiveDeviceLabel(track?.label || 'Active camera');
        if (settings?.width && settings?.height) {
          setStreamDimensions({ width: settings.width, height: settings.height });
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }

        setCameraActive(true);
        await refreshDevices();
      } catch (err) {
        stopCameraResources(false);
        setCameraError(classifyCameraError(err, currentCaps.isSecureContext));
      } finally {
        setStartingCamera(false);
      }
    },
    [refreshDevices, stopCameraResources]
  );

  const handleStartCamera = () => {
    void startCameraWithOptions({
      targetDeviceId: selectedDeviceId || undefined,
      targetFacingMode: facingMode
    });
  };

  const handleStopCamera = () => {
    stopCameraResources(true);
  };

  const handleDeviceChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const nextId = e.target.value;
    setSelectedDeviceId(nextId);
    if (cameraActive) {
      void startCameraWithOptions({
        targetDeviceId: nextId || undefined,
        targetFacingMode: facingMode
      });
    }
  };

  const handleToggleFacingMode = () => {
    const nextMode = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextMode);
    setSelectedDeviceId('');
    if (cameraActive) {
      void startCameraWithOptions({ targetFacingMode: nextMode });
    }
  };

  const handleCaptureStill = () => {
    const video = videoRef.current;
    if (!video || !cameraActive) return;

    const width = video.videoWidth;
    const height = video.videoHeight;
    if (width <= 0 || height <= 0) {
      setCameraError({
        code: 'STREAM_NOT_READY',
        message: 'Camera stream has not produced video frames yet.',
        guidance: 'Wait a moment for the live preview to render and try again.',
        canUseFallback: true
      });
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setSaveError('Canvas 2D context is unavailable in this browser.');
      return;
    }

    ctx.drawImage(video, 0, 0, width, height);
    const frameData = ctx.getImageData(0, 0, width, height);
    const qualityReport = analyzeImageQuality({
      width,
      height,
      data: frameData.data
    });

    canvas.toBlob((blob) => {
      if (!blob) {
        setSaveError('Failed to encode captured PNG frame.');
        return;
      }
      clearPendingCapture();
      setSaveMessage(null);
      setSaveError(null);
      setPendingCapture({
        kind: 'image',
        blob,
        previewUrl: URL.createObjectURL(blob),
        mimeType: 'image/png',
        width,
        height,
        durationMs: 0,
        capturedAt: new Date().toISOString(),
        qualityReport
      });
    }, 'image/png');
  };

  const handleStopRecording = useCallback(() => {
    clearRecordingTimer();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
  }, [clearRecordingTimer]);

  const handleStartRecording = () => {
    const stream = streamRef.current;
    const video = videoRef.current;
    if (!stream || !cameraActive) return;

    const mimeChoice = capabilities.preferredVideoMimeType;
    if (!capabilities.hasMediaRecorder || !mimeChoice) {
      setCameraError({
        code: 'RECORDER_UNSUPPORTED',
        message: 'Browser video recording (MediaRecorder) is unavailable for supported formats.',
        guidance: 'Use still capture or upload a recorded video using the fallback file picker.',
        canUseFallback: true
      });
      return;
    }

    clearPendingCapture();
    setSaveMessage(null);
    setSaveError(null);
    recordedChunksRef.current = [];

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType: mimeChoice.recorderMimeType });
    } catch {
      recorder = new MediaRecorder(stream);
    }

    const captureWidth = video?.videoWidth || streamDimensions?.width || 640;
    const captureHeight = video?.videoHeight || streamDimensions?.height || 480;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        recordedChunksRef.current.push(event.data);
      }
    };

    recorder.onerror = () => {
      clearRecordingTimer();
      setIsRecording(false);
      recorderRef.current = null;
      setSaveError('Video recording failed cleanly.');
    };

    recorder.onstop = () => {
      clearRecordingTimer();
      setIsRecording(false);
      recorderRef.current = null;
      const elapsedMs = Math.max(1, Date.now() - recordingStartedAtRef.current);
      const blob = new Blob(recordedChunksRef.current, { type: mimeChoice.normalizedMimeType });
      recordedChunksRef.current = [];
      if (blob.size <= 0) {
        setSaveError('Recorded clip contained no media bytes.');
        return;
      }
      setPendingCapture({
        kind: 'video',
        blob,
        previewUrl: URL.createObjectURL(blob),
        mimeType: mimeChoice.normalizedMimeType,
        width: captureWidth,
        height: captureHeight,
        durationMs: Math.min(MAX_VIDEO_DURATION_MS, elapsedMs),
        capturedAt: new Date().toISOString(),
        qualityReport: null
      });
    };

    recorderRef.current = recorder;
    recordingStartedAtRef.current = Date.now();
    setRecordingElapsedMs(0);
    setIsRecording(true);
    recorder.start(250);

    recordingTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - recordingStartedAtRef.current;
      setRecordingElapsedMs(elapsed);
      if (elapsed >= MAX_VIDEO_DURATION_MS) {
        handleStopRecording();
      }
    }, 200);
  };

  const handleSaveCapture = async () => {
    if (!pendingCapture) return;
    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    setInterruptedUpload(null);
    setUploadProgress({ loaded: 0, total: pendingCapture.blob.size });

    let createdUploadId: string | undefined;
    let activeCaptureSessionId = captureSessionIdRef.current;
    let captureFile: File | null = null;
    const captureMeta: Record<string, unknown> = {
      source: deviceToken ? 'paired_device_camera' : 'web_camera',
      capture_kind: pendingCapture.kind,
      device_label: activeDeviceLabel || 'unknown',
      facing_mode: facingMode,
      ...(pendingCapture.qualityReport ? { quality_report: pendingCapture.qualityReport } : {}),
      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : ''
    };

    try {
      if (!activeCaptureSessionId) {
        const session = await startCaptureSession(
          projectId,
          {
            device_id: activeDeviceLabel || selectedDeviceId || 'web-camera',
            capture_context: {
              source: deviceToken ? 'paired_device_camera' : 'web_camera',
              facing_mode: facingMode,
              device_count: devices.length
            }
          },
          deviceToken
        );
        activeCaptureSessionId = session.id;
        captureSessionIdRef.current = session.id;
      }

      const filename = buildCaptureFilename(
        pendingCapture.kind,
        pendingCapture.mimeType,
        pendingCapture.capturedAt
      );
      captureFile = new File([pendingCapture.blob], filename, { type: pendingCapture.mimeType });
      const result = await uploadProjectFile(projectId, captureFile, {
        captureSessionId: activeCaptureSessionId,
        width: pendingCapture.width,
        height: pendingCapture.height,
        durationMs: pendingCapture.kind === 'video' ? pendingCapture.durationMs : undefined,
        capturedAt: pendingCapture.capturedAt,
        deviceToken,
        metadata: captureMeta,
        onUploadSessionCreated: (uploadId) => {
          createdUploadId = uploadId;
        },
        onProgress: (loaded, total) => setUploadProgress({ loaded, total })
      });

      clearPendingCapture();
      setInterruptedUpload(null);
      setSaveMessage(
        result.duplicate
          ? `Captured frame matched existing asset ${result.asset.id}`
          : `Saved capture ${result.asset.original_filename} (sha256:${result.asset.sha256.slice(0, 12)})`
      );
      await onAssetSaved();
    } catch (err) {
      if (createdUploadId && captureFile) {
        setInterruptedUpload({
          uploadId: createdUploadId,
          file: captureFile,
          captureSessionId: activeCaptureSessionId ?? undefined,
          width: pendingCapture.width,
          height: pendingCapture.height,
          durationMs: pendingCapture.kind === 'video' ? pendingCapture.durationMs : undefined,
          capturedAt: pendingCapture.capturedAt,
          metadata: captureMeta
        });
      }
      setSaveError(getErrorText(err));
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  const handleResumeInterruptedUpload = async () => {
    if (!interruptedUpload) return;
    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    setUploadProgress({ loaded: 0, total: interruptedUpload.file.size });

    try {
      const result = await uploadProjectFile(projectId, interruptedUpload.file, {
        existingUploadId: interruptedUpload.uploadId,
        captureSessionId: interruptedUpload.captureSessionId,
        width: interruptedUpload.width,
        height: interruptedUpload.height,
        durationMs: interruptedUpload.durationMs,
        capturedAt: interruptedUpload.capturedAt,
        deviceToken,
        metadata: interruptedUpload.metadata,
        onProgress: (loaded, total) => setUploadProgress({ loaded, total })
      });

      clearPendingCapture();
      setInterruptedUpload(null);
      setSaveMessage(
        result.duplicate
          ? `Resumed upload matched existing asset ${result.asset.id}`
          : `Resumed & saved ${result.asset.original_filename} (sha256:${result.asset.sha256.slice(0, 12)})`
      );
      await onAssetSaved();
    } catch (err) {
      setSaveError(getErrorText(err));
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  const handleFallbackFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    setInterruptedUpload(null);
    setUploadProgress({ loaded: 0, total: file.size });

    let createdUploadId: string | undefined;
    let sessionId: string | undefined;
    const fallbackAt = new Date().toISOString();
    const fallbackMeta = {
      source: deviceToken ? 'paired_device_file_fallback' : 'file_capture_fallback',
      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : ''
    };

    try {
      const session = await startCaptureSession(
        projectId,
        {
          device_id: 'fallback-file-picker',
          capture_context: {
            source: fallbackMeta.source
          }
        },
        deviceToken
      );
      sessionId = session.id;

      const result = await uploadProjectFile(projectId, file, {
        captureSessionId: session.id,
        capturedAt: fallbackAt,
        deviceToken,
        metadata: fallbackMeta,
        onUploadSessionCreated: (uploadId) => {
          createdUploadId = uploadId;
        },
        onProgress: (loaded, total) => setUploadProgress({ loaded, total })
      });

      await endCaptureSession(session.id, {}, deviceToken).catch(() => undefined);
      setSaveMessage(
        result.duplicate
          ? `Fallback file matched existing asset ${result.asset.id}`
          : `Saved fallback capture ${result.asset.original_filename} (sha256:${result.asset.sha256.slice(0, 12)})`
      );
      await onAssetSaved();
    } catch (err) {
      if (createdUploadId) {
        setInterruptedUpload({
          uploadId: createdUploadId,
          file,
          captureSessionId: sessionId,
          capturedAt: fallbackAt,
          metadata: fallbackMeta
        });
      }
      setSaveError(getErrorText(err));
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  const liveStatusText = isRecording
    ? `RECORDING (${formatDurationMs(recordingElapsedMs)} / 01:00)`
    : cameraActive
      ? `CAMERA ACTIVE${activeDeviceLabel ? ` · ${activeDeviceLabel}` : ''}`
      : 'CAMERA OFF';

  const emphasizeFallback =
    !capabilities.isSecureContext || !capabilities.hasGetUserMedia || cameraError !== null;

  return (
    <section className="card" aria-label="Camera Capture">
      <div className="row-between">
        <h2>Camera Capture</h2>
        <div
          aria-live="polite"
          className={`pill ${
            isRecording ? 'indicator-recording' : cameraActive ? 'indicator-live' : ''
          }`}
          data-testid="camera-status-indicator"
        >
          {liveStatusText}
        </div>
      </div>

      <p className="muted small">
        Camera hardware remains inactive until you explicitly click Start Camera.
      </p>

      {!capabilities.isSecureContext && (
        <div className="alert warn" role="alert">
          Live camera requires HTTPS on LAN or localhost. Use `scripts/dev/setup-lan-https.sh` or
          the fallback picker below.
        </div>
      )}

      {cameraError && (
        <div className="alert error" role="alert" data-testid="camera-error-alert">
          <div>
            <strong>{cameraError.message}</strong>
            <div className="small">{cameraError.guidance}</div>
          </div>
          <button type="button" onClick={handleStartCamera} disabled={startingCamera}>
            Retry Camera
          </button>
        </div>
      )}

      <div className="camera-controls">
        {!cameraActive ? (
          <button
            type="button"
            onClick={handleStartCamera}
            disabled={
              startingCamera || !capabilities.isSecureContext || !capabilities.hasGetUserMedia
            }
          >
            {startingCamera ? 'Starting Camera...' : 'Start Camera'}
          </button>
        ) : (
          <button
            type="button"
            className="btn-secondary"
            onClick={handleStopCamera}
            disabled={saving}
          >
            Stop Camera
          </button>
        )}

        <button
          type="button"
          className="btn-secondary"
          onClick={handleToggleFacingMode}
          disabled={startingCamera || isRecording}
        >
          Lens: {facingMode === 'environment' ? 'Rear' : 'Front'} (Switch)
        </button>

        {devices.length > 0 && (
          <div className="camera-select-group">
            <label htmlFor={deviceSelectId}>Camera device</label>
            <select
              id={deviceSelectId}
              value={selectedDeviceId}
              onChange={handleDeviceChange}
              disabled={isRecording || startingCamera}
            >
              {devices.map((device) => (
                <option key={device.deviceId} value={device.deviceId}>
                  {device.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <div className="camera-stage" hidden={!cameraActive}>
        <video
          ref={videoRef}
          className="camera-video"
          playsInline
          muted
          autoPlay
          aria-label="Live camera preview"
        />
        {streamDimensions && (
          <p className="muted small">
            Live stream: {streamDimensions.width}x{streamDimensions.height}
          </p>
        )}
        <div className="inline-actions">
          <button
            type="button"
            onClick={handleCaptureStill}
            disabled={!cameraActive || isRecording || saving}
          >
            Capture Photo
          </button>
          {capabilities.hasMediaRecorder && capabilities.preferredVideoMimeType ? (
            !isRecording ? (
              <button
                type="button"
                className="btn-secondary"
                onClick={handleStartRecording}
                disabled={!cameraActive || saving}
              >
                Start Video (Max 60s)
              </button>
            ) : (
              <button type="button" className="btn-danger" onClick={handleStopRecording}>
                Stop Recording ({formatDurationMs(recordingElapsedMs)})
              </button>
            )
          ) : (
            <span className="muted small">Video recording unavailable in this browser.</span>
          )}
        </div>
      </div>

      {pendingCapture && (
        <div className="capture-preview" data-testid="capture-preview-panel">
          <h3>
            {pendingCapture.kind === 'image' ? 'Captured Photo Preview' : 'Recorded Clip Preview'}
          </h3>
          {pendingCapture.kind === 'image' ? (
            <img
              src={pendingCapture.previewUrl}
              alt="Captured still preview"
              className="camera-preview-media"
            />
          ) : (
            <video
              src={pendingCapture.previewUrl}
              controls
              muted
              playsInline
              className="camera-preview-media"
              aria-label="Recorded video clip preview"
            >
              <track kind="captions" label="Video-only capture (no audio track)" />
            </video>
          )}

          <p className="muted small">
            {pendingCapture.width}x{pendingCapture.height} · {pendingCapture.mimeType} ·{' '}
            {Math.max(1, Math.round(pendingCapture.blob.size / 1024))} KiB
            {pendingCapture.kind === 'video'
              ? ` · ${formatDurationMs(pendingCapture.durationMs)}`
              : ''}
          </p>

          {pendingCapture.qualityReport && pendingCapture.qualityReport.warnings.length > 0 && (
            <ul className="alert warn-list" aria-label="Capture quality warnings">
              {pendingCapture.qualityReport.warnings.map((warning) => (
                <li key={warning.code}>
                  <strong>Quality notice ({warning.code}):</strong> {warning.message}
                </li>
              ))}
            </ul>
          )}

          <div className="inline-actions">
            <button type="button" onClick={() => void handleSaveCapture()} disabled={saving}>
              {saving
                ? 'Saving...'
                : pendingCapture.kind === 'image'
                  ? 'Save to Project'
                  : 'Save Clip'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              onClick={clearPendingCapture}
              disabled={saving}
            >
              Retake / Discard
            </button>
          </div>
        </div>
      )}

      {uploadProgress && (
        <div className="progress-row">
          <progress value={uploadProgress.loaded} max={Math.max(1, uploadProgress.total)} />
          <span className="muted small">
            Uploading {uploadProgress.loaded} / {uploadProgress.total} bytes
          </span>
        </div>
      )}

      {saveMessage && (
        <p className="muted small" data-testid="camera-save-message">
          {saveMessage}
        </p>
      )}
      {saveError && (
        <div className="alert error" role="alert">
          <span>{saveError}</span>
          {interruptedUpload && (
            <button
              type="button"
              onClick={() => void handleResumeInterruptedUpload()}
              disabled={saving}
            >
              Resume Interrupted Upload
            </button>
          )}
        </div>
      )}

      <div className={emphasizeFallback ? 'fallback-box emphasized' : 'fallback-box'}>
        <label htmlFor={fallbackInputId}>
          Fallback Native Camera / Media File Picker (for restricted browsers or offline capture)
        </label>
        <input
          id={fallbackInputId}
          type="file"
          accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
          capture="environment"
          onChange={(e) => void handleFallbackFileUpload(e)}
          disabled={saving}
        />
      </div>
    </section>
  );
}
