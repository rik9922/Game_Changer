# Diagrams and State Machines

## System topology
See `02_SYSTEM_CONTEXT_AND_ARCHITECTURE.md`.

## Asset lifecycle
```mermaid
stateDiagram-v2
  [*] --> initiated
  initiated --> uploading
  uploading --> verifying
  uploading --> expired
  verifying --> available
  verifying --> rejected
  available --> quarantined
  available --> deletion_pending
  quarantined --> deletion_pending
  deletion_pending --> deleted
  expired --> [*]
  rejected --> [*]
  deleted --> [*]
```

## Analysis job lifecycle
```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> leased
  leased --> running
  leased --> queued: lease expired / retry
  running --> succeeded
  running --> failed
  running --> retry_wait
  retry_wait --> queued
  queued --> cancelled
  leased --> cancelled
  running --> cancelled
  succeeded --> [*]
  failed --> [*]
  cancelled --> [*]
```

## User journey
```mermaid
flowchart TD
  A[Create local workspace] --> B[Create project]
  B --> C[Pair phone]
  C --> D[Capture / import media]
  D --> E[Quality review]
  E --> F[Transfer and verify]
  F --> G[Evidence available]
  G --> H[Choose Task Pack]
  H --> I[Configure analysis]
  I --> J[Submit job]
  J --> K[Monitor processing]
  K --> L[Review result]
  L --> M{Accept result?}
  M -- Yes --> N[Approve / export]
  M -- Needs correction --> O[Annotate / request rerun]
  O --> H
```
