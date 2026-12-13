from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class JobInputManifestItem(BaseModel):
    model_config = ConfigDict(extra="allow")

    asset_id: str
    sha256: str
    mime_type: str
    byte_size: int


class ClaimedJob(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    workspace_id: str
    project_id: str
    task_pack_id: str
    task_pack_version: str
    parameters: dict[str, Any] = Field(default_factory=dict)
    input_manifest: list[JobInputManifestItem]
    attempt: int
    max_attempts: int
    timeout_seconds: int


class DeployedModelSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    model_deployment_id: str
    model_artifact_id: str
    model_artifact_kind: str
    model_name: str
    model_version: str
    model_sha256: str
    model_signature_status: str
    framework: str
    architecture: str | None = None
    abstention_threshold: float | None = None


class TaskPackModelArtifactRef(BaseModel):
    model_config = ConfigDict(extra="allow")

    model_artifact_id: str
    name: str
    version: str
    framework: str
    architecture: str | None = None
    preprocessing_version: str | None = None
    sha256: str
    has_weights: bool
    licence: dict[str, Any] = Field(default_factory=dict)


class TaskPackPipelineStage(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: str
    kind: str
    params: dict[str, Any] = Field(default_factory=dict)
    model_ref: dict[str, str] | None = None


class TaskPackExecutionSpec(BaseModel):
    model_config = ConfigDict(extra="allow")

    task_pack_id: str
    task_pack_version: str
    manifest_sha256: str
    adapter: str
    execution_pipeline: list[TaskPackPipelineStage] | None = None
    model_artifacts: list[TaskPackModelArtifactRef] = Field(default_factory=list)


class ClaimEnvelope(BaseModel):
    job: ClaimedJob
    lease_token: str
    lease_expires_at: str
    deployed_model: DeployedModelSpec | None = None
    task_pack_spec: TaskPackExecutionSpec | None = None


class HeartbeatResponse(BaseModel):
    ok: Literal[True]
    cancel_requested: bool
    lease_expires_at: str


class AnalysisResultEnvelope(BaseModel):
    schema_version: str = "1.0"
    status: Literal["complete", "partial", "insufficient_evidence"]
    payload: dict[str, Any]
    quality: dict[str, Any] = Field(default_factory=dict)
    limitations: list[str] = Field(default_factory=list)
    execution: dict[str, Any]


class WorkerHeartbeatSnapshot(BaseModel):
    timestamp: str
    worker_id: str
    pid: int
    rss_mb: float
    active_job_id: str | None
    providers: list[str]
    model_cache_count: int = 0
