from __future__ import annotations

import json
from pathlib import Path

from vision_worker.otel_traces import LocalJsonlSpanExporter, init_worker_tracing


def test_otel_batch_span_processor_exports_and_prunes_ring_buffer(tmp_path: Path) -> None:
    trace_file = tmp_path / "traces" / "spans.jsonl"
    tracer, provider = init_worker_tracing(tmp_path)

    with tracer.start_as_current_span("job.execute") as span:
        span.set_attribute("job_id", "job_test_123")
        span.set_attribute("correlation_id", "req_test_abc")

    provider.force_flush()

    assert trace_file.is_file()
    lines = [
        json.loads(line) for line in trace_file.read_text(encoding="utf-8").splitlines() if line
    ]
    assert any(r["job_id"] == "job_test_123" and r["service"] == "vision_worker" for r in lines)

    # Ring-buffer max_bytes pruning keeps file bounded cleanly
    small_file = tmp_path / "small" / "spans.jsonl"
    exporter = LocalJsonlSpanExporter(small_file, max_bytes=1024)
    small_file.parent.mkdir(parents=True, exist_ok=True)
    with small_file.open("w", encoding="utf-8") as fh:
        for idx in range(40):
            fh.write(
                json.dumps(
                    {
                        "trace_id": f"{idx:032x}",
                        "span_id": f"{idx:016x}",
                        "parent_span_id": None,
                        "service": "vision_worker",
                        "span_name": f"span_{idx}",
                        "correlation_id": None,
                        "job_id": f"job_{idx}",
                        "status": "ok",
                        "duration_ms": 1.0,
                        "attributes": {},
                        "timestamp": "2026-12-12T12:00:00Z",
                    }
                )
                + "\n"
            )
    exporter._prune_locked()
    assert small_file.stat().st_size <= 1024
