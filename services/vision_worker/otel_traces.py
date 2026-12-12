"""Local ring-buffered OpenTelemetry BatchSpanProcessor sink (ADR-008)."""

from __future__ import annotations

import json
import os
import threading
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from opentelemetry import trace
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import ReadableSpan, TracerProvider
from opentelemetry.sdk.trace.export import (
    BatchSpanProcessor,
    SpanExporter,
    SpanExportResult,
)

DEFAULT_TRACE_MAX_DAYS = 7
DEFAULT_TRACE_MAX_BYTES = 100 * 1024 * 1024


class LocalJsonlSpanExporter(SpanExporter):
    """Export OpenTelemetry spans to a bounded local JSONL ring buffer."""

    def __init__(
        self,
        trace_file: Path,
        *,
        max_days: int = DEFAULT_TRACE_MAX_DAYS,
        max_bytes: int = DEFAULT_TRACE_MAX_BYTES,
    ) -> None:
        self.trace_file = trace_file
        self.max_days = max(1, max_days)
        self.max_bytes = max(1024, max_bytes)
        self._lock = threading.Lock()

    def export(self, spans: Sequence[ReadableSpan]) -> SpanExportResult:
        if not spans:
            return SpanExportResult.SUCCESS

        lines: list[str] = []
        for span in spans:
            ctx = span.get_span_context()
            parent = span.parent
            attrs = dict(span.attributes or {})
            start_ns = int(span.start_time or 0)
            end_ns = int(span.end_time or start_ns)
            duration_ms = round(max(0.0, (end_ns - start_ns) / 1_000_000.0), 3)
            ts_dt = datetime.fromtimestamp(
                (end_ns / 1_000_000_000.0) if end_ns > 0 else datetime.now(UTC).timestamp(),
                tz=UTC,
            )
            record: dict[str, Any] = {
                "trace_id": f"{ctx.trace_id:032x}" if ctx else "0" * 32,
                "span_id": f"{ctx.span_id:016x}" if ctx else "0" * 16,
                "parent_span_id": f"{parent.span_id:016x}" if parent else None,
                "service": "vision_worker",
                "span_name": span.name,
                "correlation_id": str(attrs.get("correlation_id"))
                if attrs.get("correlation_id") is not None
                else None,
                "job_id": str(attrs.get("job_id")) if attrs.get("job_id") is not None else None,
                "status": "error" if span.status.status_code.name == "ERROR" else "ok",
                "duration_ms": duration_ms,
                "attributes": {
                    str(k): v for k, v in attrs.items() if isinstance(v, (str, int, float, bool))
                },
                "timestamp": ts_dt.isoformat().replace("+00:00", "Z"),
            }
            lines.append(json.dumps(record, separators=(",", ":")))

        with self._lock:
            self.trace_file.parent.mkdir(parents=True, exist_ok=True)
            with self.trace_file.open("a", encoding="utf-8") as fh:
                fh.write("\n".join(lines) + "\n")

            if self.trace_file.stat().st_size > self.max_bytes:
                self._prune_locked()

        return SpanExportResult.SUCCESS

    def _prune_locked(self) -> None:
        raw = self.trace_file.read_text(encoding="utf-8", errors="ignore")
        cutoff = datetime.now(UTC) - timedelta(days=self.max_days)
        target_bytes = int(self.max_bytes * 0.8)
        kept: list[str] = []
        running = 0
        for line in reversed(raw.splitlines()):
            s = line.strip()
            if not s:
                continue
            try:
                parsed = json.loads(s)
                ts_raw = str(parsed.get("timestamp", ""))
                if ts_raw:
                    dt = datetime.fromisoformat(ts_raw.replace("Z", "+00:00"))
                    if dt < cutoff:
                        continue
            except Exception:
                continue
            line_bytes = len((s + "\n").encode("utf-8"))
            if running + line_bytes > target_bytes and kept:
                break
            kept.append(s)
            running += line_bytes

        kept.reverse()
        tmp = self.trace_file.with_name(f".{self.trace_file.name}.{os.getpid()}.tmp")
        tmp.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")
        os.replace(tmp, self.trace_file)

    def shutdown(self) -> None:
        return None


_PROVIDER: TracerProvider | None = None


def init_worker_tracing(
    var_root: Path,
    *,
    max_days: int = DEFAULT_TRACE_MAX_DAYS,
    max_bytes: int = DEFAULT_TRACE_MAX_BYTES,
) -> tuple[trace.Tracer, TracerProvider]:
    """Initialize process-wide OpenTelemetry BatchSpanProcessor writing bounded JSONL."""
    global _PROVIDER
    if _PROVIDER is None:
        exporter = LocalJsonlSpanExporter(
            var_root / "traces" / "spans.jsonl",
            max_days=max_days,
            max_bytes=max_bytes,
        )
        provider = TracerProvider(resource=Resource.create({"service.name": "vision_worker"}))
        provider.add_span_processor(BatchSpanProcessor(exporter, schedule_delay_millis=500))
        _PROVIDER = provider
    return _PROVIDER.get_tracer("vision_worker"), _PROVIDER
