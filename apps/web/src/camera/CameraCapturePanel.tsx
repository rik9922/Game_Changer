import type { MediaAsset, RetentionMode } from '@camera-intel/api-contracts';
import { type ChangeEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  ApiClientError,
  endCaptureSession,
  listProjectAssets,
  startCaptureSession,
  uploadProjectFile
} from '../lib/api.js';
import { ResumableUploadHttpError } from '../transfer/resumable-upload.js';
import {
  type ActiveTrackHardwareCaps,
  type CameraErrorInfo,
  type ImageQualityReport,
  MAX_VIDEO_DURATION_MS,
  analyzeImageQuality,
  buildCaptureFilename,
  checkCameraCapabilities,
  classifyCameraError,
  inspectActiveTrackCapabilities,
  stopMediaStream
} from './camera-utils.js';
import {
  type PendingUploadRecord,
  listPendingUploads,
  removePendingUpload,
  savePendingUpload
} from './pending-upload-store.js';

export type CaptureTransferStage =
  | 'idle'
  | 'pending'
  | 'uploading'
  | 'quarantined'
  | 'verified'
  | 'interrupted';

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
  const resolutionSelectId = useId();
  const retentionSelectId = useId();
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
  const [trackCaps, setTrackCaps] = useState<ActiveTrackHardwareCaps | null>(null);
  const [selectedResolution, setSelectedResolution] = useState<string>('');
  const [torchOn, setTorchOn] = useState(false);
  const [retentionMode, setRetentionMode] = useState<RetentionMode>('standard');
  const [pilotSpecimenId, setPilotSpecimenId] = useState<string>('');
  const [pilotBatchId, setPilotBatchId] = useState<string>('');
  const [pilotSceneId, setPilotSceneId] = useState<string>('');
  const [pilotProtocolId, setPilotProtocolId] = useState<string>('p33.particle_tray.v1');
  const [pilotMaterial, setPilotMaterial] = useState<string>('');
  const [pilotExpectedParticles, setPilotExpectedParticles] = useState<string>('');
  const [pilotExpectedForeign, setPilotExpectedForeign] = useState<string>('');
  const [pilotReuseBasis, setPilotReuseBasis] = useState<string>('');
  const [streamDimensions, setStreamDimensions] = useState<{
    width: number;
    height: number;
  } | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);

  const [pendingCapture, setPendingCapture] = useState<PendingCapture | null>(null);
  const [transferStage, setTransferStage] = useState<CaptureTransferStage>('idle');
  const [saving, setSaving] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ loaded: number; total: number } | null>(
    null
  );
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [persistedPendingUploads, setPersistedPendingUploads] = useState<PendingUploadRecord[]>([]);
  const [lastVerifiedAsset, setLastVerifiedAsset] = useState<MediaAsset | null>(null);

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
      setTrackCaps(null);
      setSelectedResolution('');
      setTorchOn(false);

      if (endSession && captureSessionIdRef.current) {
        const sessionToEnd = captureSessionIdRef.current;
        captureSessionIdRef.current = null;
        void endCaptureSession(sessionToEnd, {}, deviceToken).catch(() => undefined);
      }
    },
    [clearRecordingTimer, deviceToken]
  );

  const refreshPersistedPending = useCallback(async () => {
    try {
      const items = await listPendingUploads(projectId, Boolean(deviceToken));
      setPersistedPendingUploads(items);
    } catch {
      setPersistedPendingUploads([]);
    }
  }, [projectId, deviceToken]);

  useEffect(() => {
    void refreshPersistedPending();
  }, [refreshPersistedPending]);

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
      setTransferStage('idle');
      setLastVerifiedAsset(null);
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
        const caps = inspectActiveTrackCapabilities(track);
        setTrackCaps(caps);
        setActiveDeviceLabel(track?.label || 'Active camera');
        if (settings?.width && settings?.height) {
          setStreamDimensions({ width: settings.width, height: settings.height });
          setSelectedResolution(`${settings.width}x${settings.height}`);
        } else {
          setSelectedResolution('');
        }
        setTorchOn(false);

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

  const handleResolutionChange = async (e: ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    setSelectedResolution(val);
    const parts = val.split('x').map((n) => Number(n));
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || parts.length !== 2 || !parts[0] || !parts[1]) return;
    try {
      await track.applyConstraints({
        width: { ideal: parts[0] },
        height: { ideal: parts[1] }
      });
      const updated = inspectActiveTrackCapabilities(track);
      setTrackCaps(updated);
      if (updated.settings.width && updated.settings.height) {
        setStreamDimensions({
          width: updated.settings.width,
          height: updated.settings.height
        });
      }
    } catch {
      // Some hardware refuses dynamic constraint changes; reflect actual current track settings
      setTrackCaps(inspectActiveTrackCapabilities(track));
    }
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !trackCaps?.torchSupported) return;
    const nextTorch = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: nextTorch } as unknown as MediaTrackConstraintSet]
      });
      setTorchOn(nextTorch);
    } catch {
      setTorchOn(false);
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
      setLastVerifiedAsset(null);
      setTransferStage('pending');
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
      setTransferStage('pending');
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

  const awaitAssetVerificationIfNeeded = useCallback(
    async (asset: MediaAsset): Promise<MediaAsset> => {
      if (asset.state === 'ready' || asset.state === 'verification_failed' || deviceToken) {
        setTransferStage(asset.state === 'ready' ? 'verified' : 'quarantined');
        return asset;
      }
      setTransferStage('quarantined');
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 350));
        try {
          const all = await listProjectAssets(projectId);
          const found = all.find((a) => a.id === asset.id);
          if (found && (found.state === 'ready' || found.state === 'verification_failed')) {
            setTransferStage(found.state === 'ready' ? 'verified' : 'quarantined');
            return found;
          }
        } catch {
          // Stop polling gracefully if transient network drop occurred
          break;
        }
      }
      return asset;
    },
    [deviceToken, projectId]
  );

  const handleRetakeCapture = () => {
    clearPendingCapture();
    setSaveError(null);
    setSaveMessage(null);
    setTransferStage('idle');
    if (!cameraActive && capabilities.isSecureContext && capabilities.hasGetUserMedia) {
      void startCameraWithOptions({
        targetDeviceId: selectedDeviceId || undefined,
        targetFacingMode: facingMode
      });
    }
  };

  const handleSaveCapture = async () => {
    if (!pendingCapture) return;
    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    setLastVerifiedAsset(null);
    setTransferStage('uploading');
    setUploadProgress({ loaded: 0, total: pendingCapture.blob.size });

    const pendingRecordId = `pend_${
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    }`;
    let createdUploadId: string | undefined;
    let activeCaptureSessionId = captureSessionIdRef.current;
    const filename = buildCaptureFilename(
      pendingCapture.kind,
      pendingCapture.mimeType,
      pendingCapture.capturedAt
    );
    const captureFile = new File([pendingCapture.blob], filename, {
      type: pendingCapture.mimeType
    });
    const buildPilotMetadataFields = (): Record<string, unknown> => {
      const refParticleNum = Number.parseInt(pilotExpectedParticles, 10);
      const refForeignNum = Number.parseInt(pilotExpectedForeign, 10);
      const hasRef =
        pilotMaterial.trim() ||
        (!Number.isNaN(refParticleNum) && refParticleNum >= 0) ||
        (!Number.isNaN(refForeignNum) && refForeignNum >= 0);
      return {
        data_source: deviceToken ? 'mobile_paired_capture' : 'local_camera_capture',
        ...(pilotSpecimenId.trim() ? { specimen_id: pilotSpecimenId.trim() } : {}),
        ...(pilotBatchId.trim() ? { batch_id: pilotBatchId.trim() } : {}),
        ...(pilotSceneId.trim() ? { scene_id: pilotSceneId.trim() } : {}),
        ...(pilotProtocolId.trim() ? { acquisition_protocol_id: pilotProtocolId.trim() } : {}),
        ...(pilotReuseBasis.trim() ? { reuse_basis: pilotReuseBasis.trim() } : {}),
        ...(hasRef
          ? {
              physical_reference_record: {
                reference_method:
                  !Number.isNaN(refForeignNum) && refForeignNum >= 0 && Number.isNaN(refParticleNum)
                    ? 'seeded_contaminant_count'
                    : 'manual_physical_tally',
                ...(pilotMaterial.trim() ? { sample_material: pilotMaterial.trim() } : {}),
                ...(!Number.isNaN(refParticleNum) && refParticleNum >= 0
                  ? { expected_particle_count: refParticleNum }
                  : {}),
                ...(!Number.isNaN(refForeignNum) && refForeignNum >= 0
                  ? { expected_foreign_count: refForeignNum }
                  : {})
              }
            }
          : {})
      };
    };

    const captureMeta: Record<string, unknown> = {
      source: deviceToken ? 'paired_device_camera' : 'web_camera',
      capture_kind: pendingCapture.kind,
      device_label: activeDeviceLabel || 'unknown',
      facing_mode: facingMode,
      ...(pendingCapture.qualityReport ? { quality_report: pendingCapture.qualityReport } : {}),
      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      ...buildPilotMetadataFields()
    };

    try {
      await savePendingUpload({
        id: pendingRecordId,
        projectId,
        filename,
        mimeType: pendingCapture.mimeType,
        byteSize: captureFile.size,
        blob: pendingCapture.blob,
        captureSessionId: activeCaptureSessionId ?? undefined,
        width: pendingCapture.width,
        height: pendingCapture.height,
        durationMs: pendingCapture.kind === 'video' ? pendingCapture.durationMs : undefined,
        capturedAt: pendingCapture.capturedAt,
        retentionMode: deviceToken ? undefined : retentionMode,
        metadata: captureMeta,
        isPairedDevice: Boolean(deviceToken),
        status: 'uploading',
        updatedAt: new Date().toISOString()
      });
      await refreshPersistedPending();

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

      const result = await uploadProjectFile(projectId, captureFile, {
        captureSessionId: activeCaptureSessionId,
        width: pendingCapture.width,
        height: pendingCapture.height,
        durationMs: pendingCapture.kind === 'video' ? pendingCapture.durationMs : undefined,
        capturedAt: pendingCapture.capturedAt,
        retentionMode: deviceToken ? undefined : retentionMode,
        deviceToken,
        metadata: captureMeta,
        onUploadSessionCreated: (uploadId) => {
          createdUploadId = uploadId;
          void savePendingUpload({
            id: pendingRecordId,
            projectId,
            uploadId,
            filename,
            mimeType: pendingCapture.mimeType,
            byteSize: captureFile.size,
            blob: pendingCapture.blob,
            captureSessionId: activeCaptureSessionId ?? undefined,
            width: pendingCapture.width,
            height: pendingCapture.height,
            durationMs: pendingCapture.kind === 'video' ? pendingCapture.durationMs : undefined,
            capturedAt: pendingCapture.capturedAt,
            retentionMode: deviceToken ? undefined : retentionMode,
            metadata: captureMeta,
            isPairedDevice: Boolean(deviceToken),
            status: 'uploading',
            updatedAt: new Date().toISOString()
          }).then(() => refreshPersistedPending());
        },
        onProgress: (loaded, total) => setUploadProgress({ loaded, total })
      });

      await removePendingUpload(pendingRecordId);
      await refreshPersistedPending();
      clearPendingCapture();

      const finalAsset = await awaitAssetVerificationIfNeeded(result.asset);
      setLastVerifiedAsset(finalAsset);
      setSaveMessage(
        result.duplicate
          ? `Captured frame matched existing asset ${finalAsset.id} (${finalAsset.state})`
          : `Saved capture ${finalAsset.original_filename} · state: ${finalAsset.state} (sha256:${finalAsset.sha256.slice(0, 12)})`
      );
      await onAssetSaved();
    } catch (err) {
      const msg = getErrorText(err);
      setTransferStage('interrupted');
      await savePendingUpload({
        id: pendingRecordId,
        projectId,
        uploadId: createdUploadId,
        filename,
        mimeType: pendingCapture.mimeType,
        byteSize: captureFile.size,
        blob: pendingCapture.blob,
        captureSessionId: activeCaptureSessionId ?? undefined,
        width: pendingCapture.width,
        height: pendingCapture.height,
        durationMs: pendingCapture.kind === 'video' ? pendingCapture.durationMs : undefined,
        capturedAt: pendingCapture.capturedAt,
        retentionMode: deviceToken ? undefined : retentionMode,
        metadata: captureMeta,
        isPairedDevice: Boolean(deviceToken),
        status: 'interrupted',
        lastError: msg,
        updatedAt: new Date().toISOString()
      });
      await refreshPersistedPending();
      setSaveError(msg);
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  const handleResumePersistedUpload = async (record: PendingUploadRecord) => {
    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    setLastVerifiedAsset(null);
    setTransferStage('uploading');
    setUploadProgress({ loaded: 0, total: record.byteSize });

    let nextUploadId = record.uploadId;
    const file = new File([record.blob], record.filename, { type: record.mimeType });
    try {
      const result = await uploadProjectFile(projectId, file, {
        existingUploadId: record.uploadId,
        captureSessionId: record.captureSessionId,
        width: record.width,
        height: record.height,
        durationMs: record.durationMs,
        capturedAt: record.capturedAt,
        retentionMode: deviceToken ? undefined : record.retentionMode,
        deviceToken,
        metadata: record.metadata,
        onUploadSessionCreated: (uploadId) => {
          nextUploadId = uploadId;
          void savePendingUpload({
            ...record,
            uploadId,
            status: 'uploading',
            updatedAt: new Date().toISOString()
          }).then(() => refreshPersistedPending());
        },
        onProgress: (loaded, total) => setUploadProgress({ loaded, total })
      });

      await removePendingUpload(record.id);
      await refreshPersistedPending();
      clearPendingCapture();

      const finalAsset = await awaitAssetVerificationIfNeeded(result.asset);
      setLastVerifiedAsset(finalAsset);
      setSaveMessage(
        result.duplicate
          ? `Resumed upload matched existing asset ${finalAsset.id}`
          : `Resumed & verified ${finalAsset.original_filename} · state: ${finalAsset.state} (sha256:${finalAsset.sha256.slice(0, 12)})`
      );
      await onAssetSaved();
    } catch (err) {
      const msg = getErrorText(err);
      setTransferStage('interrupted');
      await savePendingUpload({
        ...record,
        uploadId: nextUploadId,
        status: 'interrupted',
        lastError: msg,
        updatedAt: new Date().toISOString()
      });
      await refreshPersistedPending();
      setSaveError(msg);
    } finally {
      setSaving(false);
      setUploadProgress(null);
    }
  };

  const handleDiscardPersistedUpload = async (id: string) => {
    await removePendingUpload(id);
    await refreshPersistedPending();
  };

  const handleFallbackFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    setLastVerifiedAsset(null);
    setTransferStage('uploading');
    setUploadProgress({ loaded: 0, total: file.size });

    const pendingRecordId = `pend_${
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    }`;
    let createdUploadId: string | undefined;
    let sessionId: string | undefined;
    const fallbackAt = new Date().toISOString();
    const refParticleNum = Number.parseInt(pilotExpectedParticles, 10);
    const refForeignNum = Number.parseInt(pilotExpectedForeign, 10);
    const hasRef =
      pilotMaterial.trim() ||
      (!Number.isNaN(refParticleNum) && refParticleNum >= 0) ||
      (!Number.isNaN(refForeignNum) && refForeignNum >= 0);
    const fallbackMeta: Record<string, unknown> = {
      source: deviceToken ? 'paired_device_file_fallback' : 'file_capture_fallback',
      data_source: deviceToken ? 'mobile_paired_capture' : 'local_file_import',
      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
      ...(pilotSpecimenId.trim() ? { specimen_id: pilotSpecimenId.trim() } : {}),
      ...(pilotBatchId.trim() ? { batch_id: pilotBatchId.trim() } : {}),
      ...(pilotSceneId.trim() ? { scene_id: pilotSceneId.trim() } : {}),
      ...(pilotProtocolId.trim() ? { acquisition_protocol_id: pilotProtocolId.trim() } : {}),
      ...(pilotReuseBasis.trim() ? { reuse_basis: pilotReuseBasis.trim() } : {}),
      ...(hasRef
        ? {
            physical_reference_record: {
              reference_method: 'manual_physical_tally',
              ...(pilotMaterial.trim() ? { sample_material: pilotMaterial.trim() } : {}),
              ...(!Number.isNaN(refParticleNum) && refParticleNum >= 0
                ? { expected_particle_count: refParticleNum }
                : {}),
              ...(!Number.isNaN(refForeignNum) && refForeignNum >= 0
                ? { expected_foreign_count: refForeignNum }
                : {})
            }
          }
        : {})
    };

    try {
      await savePendingUpload({
        id: pendingRecordId,
        projectId,
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        byteSize: file.size,
        blob: file,
        capturedAt: fallbackAt,
        retentionMode: deviceToken ? undefined : retentionMode,
        metadata: fallbackMeta,
        isPairedDevice: Boolean(deviceToken),
        status: 'uploading',
        updatedAt: new Date().toISOString()
      });
      await refreshPersistedPending();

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
        retentionMode: deviceToken ? undefined : retentionMode,
        deviceToken,
        metadata: fallbackMeta,
        onUploadSessionCreated: (uploadId) => {
          createdUploadId = uploadId;
          void savePendingUpload({
            id: pendingRecordId,
            projectId,
            uploadId,
            filename: file.name,
            mimeType: file.type || 'application/octet-stream',
            byteSize: file.size,
            blob: file,
            captureSessionId: sessionId,
            capturedAt: fallbackAt,
            retentionMode: deviceToken ? undefined : retentionMode,
            metadata: fallbackMeta,
            isPairedDevice: Boolean(deviceToken),
            status: 'uploading',
            updatedAt: new Date().toISOString()
          }).then(() => refreshPersistedPending());
        },
        onProgress: (loaded, total) => setUploadProgress({ loaded, total })
      });

      await endCaptureSession(session.id, {}, deviceToken).catch(() => undefined);
      await removePendingUpload(pendingRecordId);
      await refreshPersistedPending();

      const finalAsset = await awaitAssetVerificationIfNeeded(result.asset);
      setLastVerifiedAsset(finalAsset);
      setSaveMessage(
        result.duplicate
          ? `Fallback file matched existing asset ${finalAsset.id}`
          : `Saved fallback capture ${finalAsset.original_filename} · state: ${finalAsset.state} (sha256:${finalAsset.sha256.slice(0, 12)})`
      );
      await onAssetSaved();
    } catch (err) {
      const msg = getErrorText(err);
      setTransferStage('interrupted');
      await savePendingUpload({
        id: pendingRecordId,
        projectId,
        uploadId: createdUploadId,
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        byteSize: file.size,
        blob: file,
        captureSessionId: sessionId,
        capturedAt: fallbackAt,
        retentionMode: deviceToken ? undefined : retentionMode,
        metadata: fallbackMeta,
        isPairedDevice: Boolean(deviceToken),
        status: 'interrupted',
        lastError: msg,
        updatedAt: new Date().toISOString()
      });
      await refreshPersistedPending();
      setSaveError(msg);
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

  const canSwitchFacing =
    !cameraActive || (trackCaps?.facingModes.length ?? 0) > 1 || devices.length > 1;

  return (
    <section className="cip-capture-root" aria-label="Camera Capture">
      <div className="row-between" style={{ marginBottom: 8 }}>
        <div className="inline-actions">
          <div
            aria-live="polite"
            className={`pill ${
              isRecording ? 'indicator-recording' : cameraActive ? 'indicator-live' : ''
            }`}
            data-testid="camera-status-indicator"
          >
            {liveStatusText}
          </div>
          <span className="small muted">
            Hardware remains inactive until you explicitly click Start Camera.
          </span>
        </div>

        <div
          className="capture-stage-bar"
          style={{ margin: 0 }}
          data-testid="capture-transfer-stages"
        >
          <span className={`pill ${transferStage === 'pending' ? 'indicator-live' : ''}`}>
            1. Pending
          </span>
          <span
            className={`pill ${transferStage === 'uploading' ? 'indicator-live' : transferStage === 'interrupted' ? 'indicator-recording' : ''}`}
          >
            {transferStage === 'interrupted' ? '2. Interrupted' : '2. Uploading'}
          </span>
          <span className={`pill ${transferStage === 'quarantined' ? 'indicator-live' : ''}`}>
            3. Quarantined
          </span>
          <span className={`pill ${transferStage === 'verified' ? 'indicator-live' : ''}`}>
            4. Verified{lastVerifiedAsset ? ` (${lastVerifiedAsset.state})` : ''}
          </span>
        </div>
      </div>

      {!capabilities.isSecureContext && (
        <div className="alert warn" role="alert" style={{ marginBottom: 12 }}>
          Live camera requires HTTPS on LAN or localhost. Use `scripts/dev/setup-lan-https.sh` or
          the fallback picker.
        </div>
      )}

      {cameraError && (
        <div
          className="alert error"
          role="alert"
          data-testid="camera-error-alert"
          style={{ marginBottom: 12 }}
        >
          <div>
            <strong>{cameraError.message}</strong>
            <div className="small">{cameraError.guidance}</div>
          </div>
          <button type="button" onClick={handleStartCamera} disabled={startingCamera}>
            Retry Camera
          </button>
        </div>
      )}

      <div className="cip-capture-3col">
        {/* Left Rail: Camera Controls */}
        <div className="card cip-capture-rail">
          <div className="row-between">
            <h2 style={{ margin: 0 }}>Camera controls</h2>
            <span className={`pill ${cameraActive ? 'indicator-live' : ''}`}>
              {cameraActive ? 'LIVE' : 'STANDBY'}
            </span>
          </div>

          <div className="stack" style={{ marginTop: 14 }}>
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

            {canSwitchFacing && (
              <button
                type="button"
                className="btn-secondary"
                onClick={handleToggleFacingMode}
                disabled={startingCamera || isRecording}
              >
                Lens: {facingMode === 'environment' ? 'Rear' : 'Front'} (Switch)
              </button>
            )}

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

            {cameraActive && trackCaps && trackCaps.supportedResolutions.length > 1 && (
              <div className="camera-select-group">
                <label htmlFor={resolutionSelectId}>Resolution</label>
                <select
                  id={resolutionSelectId}
                  data-testid="camera-resolution-select"
                  value={selectedResolution}
                  onChange={(e) => void handleResolutionChange(e)}
                  disabled={isRecording || startingCamera}
                >
                  {trackCaps.supportedResolutions.map((preset) => (
                    <option key={preset.label} value={`${preset.width}x${preset.height}`}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {cameraActive && trackCaps?.torchSupported && (
              <button
                type="button"
                className={torchOn ? 'btn-active-mode' : 'btn-secondary'}
                data-testid="camera-torch-toggle"
                onClick={() => void handleToggleTorch()}
              >
                {torchOn ? 'Torch: ON' : 'Torch: OFF'}
              </button>
            )}

            {cameraActive && trackCaps && (
              <div className="ml-subcard small muted" data-testid="camera-hardware-caps">
                <strong>Track Capabilities:</strong>
                <span>
                  Exposure:{' '}
                  {trackCaps.exposureModes.length > 0
                    ? trackCaps.exposureModes.join(', ')
                    : 'Not exposed by browser'}
                </span>
                <span>
                  Focus:{' '}
                  {trackCaps.focusModes.length > 0
                    ? trackCaps.focusModes.join(', ')
                    : 'Not exposed by browser'}
                </span>
                <span>
                  Torch: {trackCaps.torchSupported ? 'Supported' : 'Not exposed by browser'}
                </span>
              </div>
            )}

            <p className="small muted" style={{ margin: '6px 0 0 0' }}>
              Keep the specimen plane centred. Avoid changing the lens profile mid-session.
            </p>
          </div>
        </div>

        {/* Center Column: Viewport & Dark Forest Action Card */}
        <div className="stack">
          <div className="card cip-capture-viewport">
            <div className="row-between" style={{ marginBottom: 10 }}>
              <span className="cip-eyebrow">
                {cameraActive && streamDimensions
                  ? `LIVE PREVIEW · ${streamDimensions.width} × ${streamDimensions.height}${trackCaps?.settings.frameRate ? ` · ${trackCaps.settings.frameRate} FPS` : ''}`
                  : 'CAMERA VIEWPORT'}
              </span>
            </div>

            {!cameraActive && !pendingCapture && (
              <div className="cip-viewport-standby">
                <strong>Camera standby</strong>
                <span className="small muted">
                  Click Start Camera in Camera controls or import media using the fallback picker.
                </span>
              </div>
            )}

            <div className="camera-stage" hidden={!cameraActive} style={{ marginTop: 0 }}>
              <video
                ref={videoRef}
                className="camera-video"
                playsInline
                muted
                autoPlay
                aria-label="Live camera preview"
              />
            </div>

            {pendingCapture && (
              <div className="capture-preview" data-testid="capture-preview-panel">
                <h3>
                  {pendingCapture.kind === 'image'
                    ? 'Captured Photo Preview'
                    : 'Recorded Clip Preview'}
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

                {pendingCapture.qualityReport &&
                  pendingCapture.qualityReport.warnings.length > 0 && (
                    <ul className="alert warn-list" aria-label="Capture quality warnings">
                      {pendingCapture.qualityReport.warnings.map((warning) => (
                        <li key={warning.code}>
                          <strong>Quality notice ({warning.code}):</strong> {warning.message}
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
            )}
          </div>

          <div className="cip-card-dark cip-capture-action-bar">
            <div>
              <div style={{ fontSize: 15, fontWeight: 600 }}>
                {pendingCapture
                  ? 'Confirm capture'
                  : cameraActive
                    ? 'Ready to capture'
                    : 'Capture standby'}
              </div>
              <div className="small" style={{ color: 'var(--cip-dark-muted)', marginTop: 4 }}>
                SHA-256 computed on server ingest · Retention: {retentionMode}
              </div>
            </div>

            <div className="inline-actions">
              {cameraActive && !pendingCapture && (
                <>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handleCaptureStill}
                    disabled={!cameraActive || isRecording || saving}
                  >
                    Capture Photo
                  </button>
                  {capabilities.hasMediaRecorder &&
                    capabilities.preferredVideoMimeType &&
                    (!isRecording ? (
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
                    ))}
                </>
              )}

              {pendingCapture && (
                <>
                  <button
                    type="button"
                    className="btn-secondary"
                    data-testid="camera-confirm-upload"
                    onClick={() => void handleSaveCapture()}
                    disabled={saving}
                  >
                    {saving
                      ? 'Uploading...'
                      : pendingCapture.kind === 'image'
                        ? 'Confirm & Save to Project'
                        : 'Confirm & Save Clip'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    data-testid="camera-retake-btn"
                    onClick={handleRetakeCapture}
                    disabled={saving}
                  >
                    Retake
                  </button>
                </>
              )}
            </div>
          </div>

          {uploadProgress && (
            <div className="card progress-row" style={{ marginTop: 0 }}>
              <progress value={uploadProgress.loaded} max={Math.max(1, uploadProgress.total)} />
              <span className="muted small">
                Uploading {uploadProgress.loaded} / {uploadProgress.total} bytes
              </span>
            </div>
          )}

          {saveMessage && (
            <div className="alert success" data-testid="camera-save-message">
              {saveMessage}
            </div>
          )}
          {saveError && (
            <div className="alert error" role="alert">
              <span>{saveError}</span>
            </div>
          )}

          {persistedPendingUploads.length > 0 && (
            <div
              className="card"
              style={{ background: 'var(--cip-warning-soft)', borderColor: 'var(--cip-warning)' }}
              data-testid="pending-uploads-recovery"
            >
              <h3>Pending / Interrupted Captures ({persistedPendingUploads.length})</h3>
              <p className="small muted">
                Saved in IndexedDB so chunked transfers can resume cleanly after network drop or
                reload.
              </p>
              <ul className="list">
                {persistedPendingUploads.map((rec) => (
                  <li key={rec.id} className="project-item small">
                    <div>
                      <strong>{rec.filename}</strong> (
                      {Math.max(1, Math.round(rec.byteSize / 1024))} KiB · {rec.status}
                      {rec.uploadId ? ` · upload ${rec.uploadId.slice(0, 12)}` : ''})
                      {rec.lastError && <div className="muted">{rec.lastError}</div>}
                    </div>
                    <div className="inline-actions">
                      <button
                        type="button"
                        data-testid={`resume-upload-${rec.id}`}
                        onClick={() => void handleResumePersistedUpload(rec)}
                        disabled={saving}
                      >
                        Resume Upload
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        data-testid={`discard-upload-${rec.id}`}
                        onClick={() => void handleDiscardPersistedUpload(rec.id)}
                        disabled={saving}
                      >
                        Discard
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* Right Rail: Session Details & Fallback Picker */}
        <div className="card cip-capture-rail">
          <h2>Session details</h2>
          <div className="stack" style={{ marginTop: 12 }}>
            {!deviceToken && (
              <div className="camera-select-group">
                <label htmlFor={retentionSelectId}>Retention policy</label>
                <select
                  id={retentionSelectId}
                  value={retentionMode}
                  onChange={(e) => setRetentionMode(e.target.value as RetentionMode)}
                  disabled={saving}
                >
                  <option value="standard">standard</option>
                  <option value="training_enabled">training_enabled</option>
                  <option value="ephemeral">ephemeral</option>
                </select>
              </div>
            )}

            <div className="cip-eyebrow" style={{ marginTop: 8 }}>
              CLIENT QUALITY CHECKS
            </div>
            {pendingCapture?.qualityReport ? (
              <div className="stack">
                <div className="row-between">
                  <span className="small muted">Warnings</span>
                  <span
                    className={`pill ${pendingCapture.qualityReport.warnings.length === 0 ? 'indicator-live' : ''}`}
                  >
                    {pendingCapture.qualityReport.warnings.length === 0
                      ? 'Good'
                      : `${pendingCapture.qualityReport.warnings.length} Check`}
                  </span>
                </div>
              </div>
            ) : (
              <p className="small muted" style={{ margin: 0 }}>
                Blur, exposure clipping, and resolution checks run automatically on capture.
              </p>
            )}

            <details style={{ marginTop: 4 }} data-testid="p33-capture-metadata-details">
              <summary className="small" style={{ cursor: 'pointer', fontWeight: 600 }}>
                Pilot Acquisition Metadata (P33)
              </summary>
              <div className="stack" style={{ marginTop: 8, gap: 8 }}>
                <div className="camera-select-group">
                  <label htmlFor={`${deviceSelectId}-specimen`}>Specimen ID</label>
                  <input
                    id={`${deviceSelectId}-specimen`}
                    type="text"
                    placeholder="e.g. SPEC-001"
                    value={pilotSpecimenId}
                    onChange={(e) => setPilotSpecimenId(e.target.value)}
                    disabled={saving}
                  />
                </div>
                <div className="camera-select-group">
                  <label htmlFor={`${deviceSelectId}-batch`}>Batch ID</label>
                  <input
                    id={`${deviceSelectId}-batch`}
                    type="text"
                    placeholder="e.g. BATCH-QUARTZ-01"
                    value={pilotBatchId}
                    onChange={(e) => setPilotBatchId(e.target.value)}
                    disabled={saving}
                  />
                </div>
                <div className="camera-select-group">
                  <label htmlFor={`${deviceSelectId}-scene`}>Scene / Rig ID</label>
                  <input
                    id={`${deviceSelectId}-scene`}
                    type="text"
                    placeholder="e.g. BENCH-A-DIFFUSED"
                    value={pilotSceneId}
                    onChange={(e) => setPilotSceneId(e.target.value)}
                    disabled={saving}
                  />
                </div>
                <div className="camera-select-group">
                  <label htmlFor={`${deviceSelectId}-protocol`}>Acquisition Protocol</label>
                  <input
                    id={`${deviceSelectId}-protocol`}
                    type="text"
                    value={pilotProtocolId}
                    onChange={(e) => setPilotProtocolId(e.target.value)}
                    disabled={saving}
                  />
                </div>
                <div className="camera-select-group">
                  <label htmlFor={`${deviceSelectId}-material`}>Sample Material (optional)</label>
                  <input
                    id={`${deviceSelectId}-material`}
                    type="text"
                    placeholder="e.g. washed coarse quartz sand"
                    value={pilotMaterial}
                    onChange={(e) => setPilotMaterial(e.target.value)}
                    disabled={saving}
                  />
                </div>
                <div className="row-between" style={{ gap: 8 }}>
                  <div className="camera-select-group" style={{ flex: 1 }}>
                    <label htmlFor={`${deviceSelectId}-ref-particles`}>Ref particles</label>
                    <input
                      id={`${deviceSelectId}-ref-particles`}
                      type="number"
                      min={0}
                      placeholder="count"
                      value={pilotExpectedParticles}
                      onChange={(e) => setPilotExpectedParticles(e.target.value)}
                      disabled={saving}
                    />
                  </div>
                  <div className="camera-select-group" style={{ flex: 1 }}>
                    <label htmlFor={`${deviceSelectId}-ref-foreign`}>Ref foreign</label>
                    <input
                      id={`${deviceSelectId}-ref-foreign`}
                      type="number"
                      min={0}
                      placeholder="count"
                      value={pilotExpectedForeign}
                      onChange={(e) => setPilotExpectedForeign(e.target.value)}
                      disabled={saving}
                    />
                  </div>
                </div>
                <div className="camera-select-group">
                  <label htmlFor={`${deviceSelectId}-reuse`}>Permission / Reuse Basis</label>
                  <input
                    id={`${deviceSelectId}-reuse`}
                    type="text"
                    placeholder="e.g. internal_qc_consent"
                    value={pilotReuseBasis}
                    onChange={(e) => setPilotReuseBasis(e.target.value)}
                    disabled={saving}
                  />
                </div>
              </div>
            </details>

            <div className={emphasizeFallback ? 'fallback-box emphasized' : 'fallback-box'}>
              <label htmlFor={fallbackInputId}>Fallback Native Camera / Media File Picker</label>
              <input
                id={fallbackInputId}
                type="file"
                accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
                capture="environment"
                onChange={(e) => void handleFallbackFileUpload(e)}
                disabled={saving}
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
