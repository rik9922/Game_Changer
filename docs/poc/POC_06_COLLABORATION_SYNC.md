# POC-06 — Collaboration, Offline Work and Synchronization

**ID:** CIA-POC-06  
**Priority:** P1 after POC-01/02 data path  
**Goal:** Prove that multiple authorized users/devices can collaborate on one inspection project, work offline temporarily and reconcile changes without corrupting official measurement/evidence records.

## 1. Hypothesis

Yjs can support collaborative annotations, notes and presence, while PostgreSQL remains the source of truth for users, permissions, jobs, official measurements and audit history. Offline updates can be queued and synchronized when connectivity returns.

## 2. Data classification

### CRDT-suitable collaborative state

- Free-form inspection notes.
- Annotation geometry while in draft/review.
- Shared selection/cursor/presence.
- Collaborative checklist drafts.
- Non-authoritative review comments.

### Transactional authoritative state

- User roles and permissions.
- Job lifecycle and final status.
- Official measurement values and units.
- Calibration profile references.
- Approval/rejection decisions.
- Evidence hashes and provenance.
- Audit records.

Do not blindly CRDT-merge official measurements or authorization state. Conflicting official edits must create explicit revisions or review tasks with author, timestamp and reason.

## 3. Candidate architecture

- Yjs document per collaborative inspection workspace or bounded document.
- WebSocket provider for local-node synchronization.
- IndexedDB persistence for offline browser state.
- Awareness/presence for live cursors and participants.
- PostgreSQL records for access control, authoritative entities and audit.
- Explicit sync adapter and schema versioning.

WebRTC provider may be tested as an optional peer-to-peer path, but do not make it the only durable synchronization mechanism.

## 4. Test setup

- One local node on MacBook.
- Two or three browser clients across phone/laptop devices.
- Two separate user accounts with different roles.
- Same Wi-Fi for baseline; then disconnect one client.
- Seed inspection with original evidence, draft annotation and measurement record.

## 5. Test cases

1. Two users edit separate notes concurrently.
2. Two users edit overlapping annotation geometry.
3. One user goes offline, edits, reconnects and syncs.
4. Both users edit same draft field offline.
5. One user loses permission while offline and reconnects.
6. Duplicate updates/retries occur.
7. Browser closes before pending update is acknowledged.
8. Server restarts while clients have pending updates.
9. Schema version changes between clients.
10. Conflicting official measurement edits create explicit revisions, not silent merge.
11. Unauthorized user attempts to subscribe/read workspace document.
12. Audit trail identifies authorship and final approval.

## 6. Metrics

- Update propagation latency on LAN.
- Offline update durability.
- Reconnection and convergence time.
- Duplicate update handling.
- Conflict/revision correctness.
- Unauthorized access rejection.
- Client storage usage and quota failures.
- Server memory under concurrent clients.

## 7. Acceptance criteria

- Draft annotations and notes converge across connected clients.
- Offline edits persist locally and synchronize after reconnect.
- Permission checks are enforced server-side; hiding UI is not authorization.
- Official measurement and approval conflicts are preserved as explicit revisions.
- Original media and evidence hashes are immutable from collaborative editing.
- Server restart does not silently discard acknowledged updates.
- Schema migration behavior is documented.
- LAN collaboration works without a paid service.

## 8. Security requirements

- Workspace-scoped authorization for every document subscription and update.
- Short-lived authenticated sessions.
- Validate and rate-limit incoming update payloads.
- Do not trust client-supplied author identity.
- Persist server-side author/audit metadata.
- Avoid broadcasting sensitive data to unauthorized peers.

## 9. Deliverables

- Two/three-client collaboration prototype.
- Offline sync test report.
- Conflict-handling rules.
- Authorization tests.
- Decision on Yjs provider and persistence strategy.
