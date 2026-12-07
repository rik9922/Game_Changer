# Engineering Standards and Technology Compatibility

## 1. Compatibility-first rule

Do not blindly install the newest version or pin versions based on memory. Check official release/support documentation, package metadata and the actual target environment. Record exact versions in lockfiles after a successful clean install and test.

Current provisional direction:
- Node.js: Node 24 LTS is a conservative baseline; Node 26 LTS is a compatibility candidate. Select based on framework/toolchain support.
- Vite: current Vite 8 line is a candidate; verify Node engine requirements.
- Python: test supported versions against OpenCV, PyTorch, Core ML Tools and ONNX Runtime. Python 3.12 is a conservative candidate; do not assume 3.14 works with every dependency merely because some packages publish wheels.
- PyTorch MPS requires compatible macOS and hardware/software versions; verify on the actual Mac.
- Core ML and ONNX Runtime CoreML Execution Provider require model/operator compatibility tests.
- Do not reuse an unrelated pre-existing Python environment. Create a project-specific isolated environment.

## 2. Code organisation

Keep clear boundaries:
- UI presentation and interaction.
- API transport and validation.
- Application use cases.
- Domain rules and typed entities.
- Persistence adapters.
- Media storage adapters.
- Worker orchestration.
- Vision/ML algorithms.
- Task Pack implementations.

Do not bury domain rules in React components, route handlers or SQL queries.

## 3. Type and contract rules

- TypeScript strict mode.
- Validate untrusted input at API boundaries.
- Share schemas or generate typed clients where practical; avoid duplicating contract definitions by hand.
- Version external and persisted payloads.
- Use explicit units and coordinate systems in measurement contracts.
- Treat all browser-provided identity, role and approval fields as untrusted.
- Python worker input/output contracts must be versioned and validated.

## 4. Error handling and observability

- Use structured logging (e.g. Pino for Node and standard structured Python logging).
- No production `console.log` debugging.
- Never log passwords, tokens, session secrets, raw image/video contents or unnecessary personal data.
- Distinguish validation errors, permission errors, transient infrastructure failures, unsupported input, insufficient evidence and algorithm failures.
- Include correlation IDs/job IDs where appropriate.
- Logs must help diagnose failures without exposing private content.

## 5. Performance and memory

- Stream large media uploads; do not buffer entire large videos in application memory.
- Set upload limits and validate actual content, not only file extensions.
- Bound image resolution, clip length, frame rate/sample count and queue depth.
- Avoid uncontrolled parallel model loading.
- Cache models deliberately and support idle eviction.
- Benchmark cold and warm inference separately.
- Measure memory pressure and sustained thermal performance on the target laptop.
- Use thumbnails/derivatives for UI; retain originals separately.

## 6. Dependency review

Before adding a dependency, record:
- Purpose and alternatives.
- Exact licence and bundled third-party licences.
- Maintenance/release health.
- Platform and architecture support (especially macOS arm64).
- Runtime and disk footprint.
- Security advisories and transitive dependencies.
- Whether it requires an account, paid tier, API key or credit card.
- Exit/migration cost.

Do not add an external service when a local library or native platform capability is sufficient.

## 7. Database and migrations

- Use explicit migrations.
- Never edit production data or destructive schemas casually.
- Add indexes based on query patterns and measured plans.
- Define backup and restore procedures for authoritative metadata.
- Keep media files and database references consistent; handle orphan cleanup safely.
- Test migration from the prior schema and rollback/forward-recovery strategy.

## 8. UI quality

Every functional screen should include appropriate:
- Loading, empty, success, partial, error and offline states.
- Permission-denied and unsupported-device states.
- Progress, cancellation and retry where relevant.
- Clear distinction between original evidence, processed derivative and analysis result.
- Accessible keyboard/focus behaviour and responsive layout.
- Real interactions connected to application state and APIs.

Do not create decorative controls that imply unsupported functionality.
