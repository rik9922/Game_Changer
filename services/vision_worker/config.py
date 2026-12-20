from __future__ import annotations

import hashlib
import hmac
import os
import socket
from pathlib import Path

from pydantic import BaseModel, Field


def find_repo_root(start: Path | None = None) -> Path:
    current = (start or Path(__file__).resolve()).resolve()
    for candidate in (current, *current.parents):
        if (candidate / "package.json").is_file() and (candidate / "apps" / "api").is_dir():
            return candidate
    return Path.cwd().resolve()


def _parse_dotenv_file(dotenv_path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not dotenv_path.is_file():
        return values
    for raw_line in dotenv_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, raw_val = line.split("=", 1)
        clean_key = key.strip()
        clean_val = raw_val.strip()
        if len(clean_val) >= 2 and clean_val[0] == clean_val[-1] and clean_val[0] in {"'", '"'}:
            clean_val = clean_val[1:-1]
        if clean_key:
            values[clean_key] = clean_val
    return values


def derive_worker_auth_token(session_secret: str) -> str:
    return hmac.new(
        session_secret.encode("utf-8"),
        b"local-worker-auth-v1",
        hashlib.sha256,
    ).hexdigest()


class WorkerConfig(BaseModel):
    api_base_url: str = Field(default="http://127.0.0.1:4000")
    worker_id: str = Field(default="vision-worker-local")
    worker_auth_token: str
    var_root: Path
    heartbeat_path: Path
    poll_interval_seconds: float = Field(default=1.0, ge=0.05, le=60.0)
    lease_seconds: int = Field(default=60, ge=5, le=300)
    heartbeat_interval_seconds: float = Field(default=10.0, ge=1.0, le=120.0)
    max_image_pixels: int = Field(default=25_000_000, ge=1_000)
    max_memory_mb: int = Field(default=2048, ge=128)
    max_job_timeout_seconds: int = Field(default=120, ge=5, le=3600)
    download_chunk_bytes: int = Field(default=65_536, ge=1024, le=4 * 1024 * 1024)
    max_asset_download_bytes: int = Field(default=200 * 1024 * 1024, ge=1024)
    max_model_download_bytes: int = Field(default=256 * 1024 * 1024, ge=1024)
    max_job_staged_bytes: int = Field(default=512 * 1024 * 1024, ge=4096)
    max_download_seconds: float = Field(default=60.0, ge=1.0, le=600.0)
    model_idle_unload_seconds: float = Field(default=300.0, ge=1.0)
    prefer_coreml: bool = True

    @classmethod
    def from_env(cls, repo_root: Path | None = None) -> WorkerConfig:
        root = repo_root or find_repo_root()
        file_env = _parse_dotenv_file(root / ".env")

        def get_env(name: str, default: str = "") -> str:
            val = os.environ.get(name)
            if val is not None and val.strip() != "":
                return val.strip()
            return file_env.get(name, default).strip()

        api_host = get_env("API_HOST", "127.0.0.1")
        api_port = get_env("API_PORT", "4000")
        api_base_url = get_env("WORKER_API_BASE_URL", f"http://{api_host}:{api_port}").rstrip("/")

        raw_var_root = Path(get_env("VAR_ROOT", "./var"))
        var_root = raw_var_root if raw_var_root.is_absolute() else (root / raw_var_root).resolve()

        explicit_token = get_env("WORKER_AUTH_TOKEN")
        if explicit_token:
            worker_auth_token = explicit_token
        else:
            session_secret = get_env("SESSION_SECRET")
            if not session_secret:
                raise ValueError(
                    "WORKER_AUTH_TOKEN or SESSION_SECRET must be configured in environment or .env"
                )
            worker_auth_token = derive_worker_auth_token(session_secret)

        default_worker_id = f"vision-worker-{socket.gethostname().split('.')[0]}"
        worker_id = get_env("WORKER_ID", default_worker_id)

        return cls(
            api_base_url=api_base_url,
            worker_id=worker_id,
            worker_auth_token=worker_auth_token,
            var_root=var_root,
            heartbeat_path=var_root / "run" / "worker.heartbeat.json",
            poll_interval_seconds=float(get_env("WORKER_POLL_INTERVAL_SECONDS", "1.0")),
            lease_seconds=int(get_env("WORKER_LEASE_SECONDS", "60")),
            heartbeat_interval_seconds=float(get_env("WORKER_HEARTBEAT_INTERVAL_SECONDS", "10.0")),
            max_image_pixels=int(get_env("WORKER_MAX_IMAGE_PIXELS", "25000000")),
            max_memory_mb=int(get_env("WORKER_MAX_MEMORY_MB", "2048")),
            max_job_timeout_seconds=int(get_env("WORKER_MAX_JOB_TIMEOUT_SECONDS", "120")),
            model_idle_unload_seconds=float(get_env("WORKER_MODEL_IDLE_UNLOAD_SECONDS", "300.0")),
            prefer_coreml=get_env("WORKER_PREFER_COREML", "true").lower() in {"1", "true", "yes"},
        )
