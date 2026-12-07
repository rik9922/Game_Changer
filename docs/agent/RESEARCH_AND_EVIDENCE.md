# Research, Evidence and Decision Control

## 1. Research standard

For any material technology, algorithm, dataset, model or platform decision:
1. Start with primary sources: official docs, release notes, source repositories, licence texts and papers.
2. Check current maintenance and compatibility for macOS arm64 and the intended mobile/browser targets.
3. Compare at least one credible alternative for consequential choices.
4. Record cost, licence, data/privacy implications, operational burden, footprint and exit strategy.
5. Build a small proof of concept when documentation cannot establish actual compatibility or performance.
6. Cite sources with access date in the decision record.

Do not use marketing pages or unverified blog claims as sole evidence.

## 2. Decision categories

- **Accepted baseline:** approved for implementation within stated scope.
- **Provisional:** candidate pending POC or compatibility validation.
- **Deferred:** intentionally postponed.
- **Rejected:** not suitable under current constraints; record why.
- **Needs approval:** changes product scope, cost, privacy posture, licence exposure or core architecture.

## 3. Change-control requirements

Do not casually replace baseline technologies. A proposed change must include:
- Problem with current choice.
- Evidence the problem is real.
- Alternatives evaluated.
- Compatibility and benchmark results.
- Licence and cost analysis.
- Migration/rollback impact.
- Recommendation and confidence level.

A change to architecture is not approved merely because a newer framework exists or the agent prefers it.

## 4. Dataset and model evidence

For every dataset/model:
- Exact source and version/release.
- Dataset/model card or primary documentation.
- Licence text and commercial-use rights.
- Redistribution and attribution obligations.
- Personal/sensitive data and consent considerations.
- Collection conditions, device/camera conditions and geographic/domain bias.
- Annotation protocol and ground-truth quality.
- Train/validation/test split methodology.
- Known limitations and intended use.
- File hashes and download provenance.

Unknown or ambiguous licence means quarantine from product training/distribution until clarified. Publicly downloadable does not mean commercially reusable.

## 5. Benchmark discipline

Report:
- Hardware and OS version.
- Runtime/library/model versions.
- Input dimensions, format and dataset split.
- Cold-start and warm latency.
- Throughput and concurrency.
- Peak memory and sustained thermal behaviour.
- Accuracy/quality metrics and confidence intervals where feasible.
- Failed, skipped and abstained cases.
- Reproducible commands/configuration.

Never report only the best run. Keep raw benchmark outputs and scripts where practical.
