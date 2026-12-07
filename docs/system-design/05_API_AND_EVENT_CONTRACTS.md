# 05 — API and Event Contract Design

## 5.1 API conventions

- Base path: `/api/v1`.
- JSON request/response unless streaming media.
- OpenAPI generated from route schemas.
- Use opaque resource IDs.
- All workspace resources are authorised server-side.
- Use cursor pagination for collections.
- Use RFC 3339 UTC timestamps.
- Use explicit units and coordinate spaces.
- Standard error envelope with stable machine code and request ID.
- Idempotency keys for operations that may be retried.

Example error:
```json
{
  "error": {
    "code": "ASSET_NOT_AVAILABLE",
    "message": "The selected evidence asset is not available for analysis.",
    "request_id": "req_01..."
  }
}
```

Do not expose stack traces, filesystem paths, SQL details or secrets.

## 5.2 Endpoint map

### Health and node
- `GET /health/live` — process liveness.
- `GET /health/ready` — readiness of required dependencies.
- `GET /api/v1/node` — safe node capability/status summary.

### Identity and workspace
- `POST /api/v1/auth/session`
- `DELETE /api/v1/auth/session`
- `GET /api/v1/me`
- `GET /api/v1/workspaces`
- `POST /api/v1/workspaces`
- `GET /api/v1/workspaces/{workspaceId}/members`
- `POST /api/v1/workspaces/{workspaceId}/members`

### Projects
- `GET /api/v1/workspaces/{workspaceId}/projects`
- `POST /api/v1/workspaces/{workspaceId}/projects`
- `GET /api/v1/projects/{projectId}`

### Pairing/devices
- `POST /api/v1/workspaces/{workspaceId}/pairing-sessions`
- `POST /api/v1/device-pairing/exchange`
- `GET /api/v1/workspaces/{workspaceId}/devices`
- `DELETE /api/v1/devices/{deviceId}`

### Upload/evidence
- `POST /api/v1/projects/{projectId}/uploads`
- `PUT /api/v1/uploads/{uploadId}/chunks/{chunkIndex}`
- `POST /api/v1/uploads/{uploadId}/finalize`
- `GET /api/v1/uploads/{uploadId}`
- `GET /api/v1/projects/{projectId}/assets`
- `GET /api/v1/assets/{assetId}`
- `DELETE /api/v1/assets/{assetId}`

### Task Packs and models
- `GET /api/v1/task-packs`
- `GET /api/v1/task-packs/{taskPackId}/versions`
- `GET /api/v1/task-pack-versions/{versionId}`
- `GET /api/v1/models`

### Analysis jobs/results
- `POST /api/v1/projects/{projectId}/analysis-jobs`
- `GET /api/v1/analysis-jobs/{jobId}`
- `GET /api/v1/analysis-jobs/{jobId}/events`
- `POST /api/v1/analysis-jobs/{jobId}/cancel`
- `POST /api/v1/analysis-jobs/{jobId}/retry`
- `GET /api/v1/analysis-results/{resultId}`

### Annotation/review/calibration
- `POST /api/v1/results/{resultId}/annotations`
- `PATCH /api/v1/annotations/{annotationId}`
- `POST /api/v1/results/{resultId}/reviews`
- `GET /api/v1/calibration-profiles`
- `POST /api/v1/calibration-profiles`

### Export
- `POST /api/v1/exports`
- `GET /api/v1/exports/{exportId}`
- `GET /api/v1/exports/{exportId}/download`

## 5.3 Create analysis job request

```json
{
  "task_pack_version_id": "tpv_...",
  "input_asset_ids": ["asset_..."],
  "parameters": {
    "analysis_region": "full_frame",
    "minimum_object_area_px": 12
  },
  "calibration_profile_id": null,
  "client_request_id": "client-op-..."
}
```

The API validates parameter schema from the exact Task Pack version. The server creates a canonical immutable job snapshot. Client parameters are not passed directly to arbitrary shell commands.

## 5.4 Job response

```json
{
  "id": "job_...",
  "state": "queued",
  "task_pack": {
    "id": "particle-inspection",
    "version": "0.1.0"
  },
  "created_at": "2026-12-07T10:00:00Z",
  "progress": {
    "stage": "queued",
    "percent": 0
  },
  "links": {
    "self": "/api/v1/analysis-jobs/job_...",
    "events": "/api/v1/analysis-jobs/job_.../events"
  }
}
```

## 5.5 Event envelope

WebSocket events are notifications, not the only source of truth.

```json
{
  "event_id": "evt_...",
  "sequence": 17,
  "type": "job.progress",
  "occurred_at": "2026-12-07T10:00:15Z",
  "workspace_id": "ws_...",
  "resource_id": "job_...",
  "payload": {
    "stage": "segmentation",
    "percent": 42,
    "message_code": "PROCESSING_SEGMENTS"
  }
}
```

Client reconnect strategy:
1. Re-authenticate WebSocket.
2. Subscribe only to authorised workspace/job topics.
3. Supply last observed sequence.
4. Server replays retained events if supported, otherwise sends current snapshot.
5. Client deduplicates by event ID/sequence.

## 5.6 Worker contract

The API creates a durable job record. Worker claims it using a database transaction and lease. Worker payload includes identifiers and validated parameter snapshot, not arbitrary local paths.

Worker result envelope:
```json
{
  "schema_version": "1.0",
  "status": "complete",
  "task_pack_id": "particle-inspection",
  "task_pack_version": "0.1.0",
  "inputs": [
    {"asset_id": "asset_...", "sha256": "..."}
  ],
  "outputs": {},
  "quality": {"flags": []},
  "limitations": [],
  "execution": {
    "algorithm_version": "opencv-baseline-0.1",
    "runtime": "python",
    "runtime_version": "..."
  }
}
```

## 5.7 API security rules

- Authenticate every private endpoint.
- Authorise workspace/resource access for every request.
- Rate-limit login, pairing, upload initialisation, job creation and exports.
- Validate body, query, path and headers.
- Enforce file size and streaming limits.
- Use CSRF protections if cookie-based authentication is used.
- Apply strict origin policy and WebSocket origin/auth checks.
- Do not reveal whether a resource exists across another workspace.
- Use short-lived download links or authenticated streaming.
