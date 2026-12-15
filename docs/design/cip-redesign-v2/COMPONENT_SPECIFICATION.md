# Shared Component Library Specification (`Part 10.2`–`10.6`)

**Phase:** `P44` (`Phase 3`)  
**Rule:** One shared library reused across Public Website, Authenticated PWA, Live Studio, Mobile Companion, and Admin Console — zero page-specific duplicate badges, buttons, or metric cards. Every component honors `:root` / `[data-theme="dark"]` tokens (`tokens.css`), keyboard focus (`2px` `--cip-focus-ring`), and `aria-*` semantics.

---

## 1. Navigation Components (`13` Shared Modules — `Part 10.2`)

| Component | Key Props / Data Inputs | Dimensions & Layout | Light / Dark & Interactive States | Keyboard & ARIA |
| :--- | :--- | :--- | :--- | :--- |
| `PublicHeader` | `activeRoute`, `theme`, `onToggleTheme` | `72px` height sticky backdrop blur | Translucent `--cip-surface-glass` + hairline `--cip-border-subtle` | Landmark `<header>`, skip-to-content link, Esc closes mobile sheet |
| `DesktopSidebar` | `groups` (`Live Analysis` first), `collapsed`, `adminMode` | `244px` expanded / `68px` collapsed | Navy `--cip-nav-bg`, `--cip-nav-active-bg` pill | Arrow-key / Tab traversal, `aria-current="page"` |
| `SidebarCollapseButton` | `collapsed`, `onToggle` | `32x32px` | Bordered subtle rail control | `aria-expanded`, `aria-controls="main-nav"` |
| `NavGroup` | `label`, `items[]` | `12px` section micro-label | `--cip-text-on-nav-muted` | Grouped `<ul role="list">` |
| `NavItem` | `icon`, `label`, `to`, `badge?`, `active` | `40px` height, `10px` radius | Hover surface tint, active emerald dot + tint | Focus ring + badge tooltip |
| `TopBar` | `workspace`, `project`, `workerHealth`, `theme` | `68px` height sticky | `--cip-surface-glass` | Landmark `<nav>` breadcrumb |
| `WorkspaceSwitcher` | `workspaces[]`, `selectedId`, `onSelect` | `<= 240px` select trigger | Combobox popover (`e2`) | `role="combobox"`, arrow navigation |
| `ProjectSwitcher` | `projects[]`, `selectedId`, `onSelect` | `<= 240px` select trigger | Updates route context safely | Keyboard searchable dropdown |
| `Breadcrumbs` | `segments[]` | Inline single row | Truncates middle segments cleanly | `<nav aria-label="Breadcrumb">` |
| `GlobalSearchCommand` | `query`, `results[]` | `Ctrl/Cmd+K` modal (`560px`) | Client/API scoped results + honest empty state | Esc close, Up/Down highlight |
| `NotificationsDrawer` | `alerts[]`, `unreadCount`, `onAcknowledge` | `380px` slide drawer (`z=60`) | Severity icon + label (sessions, jobs, governance) | Focus trap, Esc returns trigger |
| `UserMenu` | `user`, `role`, `themeMode`, `onSignOut` | Popover (`220px`) | Role badge + Light/Dark/System switch | `aria-haspopup="menu"` |
| `MobileNavDrawer` & `MobileBottomNav` | `items[]`, `companionMode` | Drawer `<768px`; `60px` bottom bar (`4`–`5` max items) | High-contrast safe area padding | Swipe/Esc close + `44x44px` tap targets |

---

## 2. General Interface Components (`28` Shared Modules — `Part 10.3`)

- **Buttons & Actions:** `Button` (`primary` `--cip-action-primary`, `secondary` bordered, `ghost`, `danger`, `success`, sizes `sm 32px / md 38px / lg 44px`, spinner loading state), `IconButton` (`36x36px`, mandatory `aria-label` + `Tooltip`).
- **Containers:** `Card` (`14px` radius, `16–24px` padding, `e0/e1` border), `MetricCard` (label + `tabular-nums` value + optional unit pill + trend/freshness delta + `DEMO` slot).
- **Form Controls (`38px` min height, `6px` radius):** `TextInput`, `PasswordInput` (reveal toggle `aria-pressed`), `SearchInput`, `Select`, `Combobox`, `Checkbox`, `RadioGroup`, `Switch` (`role="switch"`), `Slider` (shows real min/max/step only when hardware exposes capability).
- **Data & Organization:** `Tabs` (`underline` / `segmented`), `DataTable` (sticky header, sortable columns, density toggle, horizontal scroll wrapper), `Pagination`, `Badge`, `StatusPill` (always icon + text), `ProgressBar` (`determinate` + `aria-valuenow`).
- **Feedback & Overlays:** `Skeleton`, `EmptyState` (paired with `assets/empty-states/*.svg` + single action CTA), `InlineAlert`, `Tooltip`, `Toast` (`z=100`, auto-pause on hover/focus), `Dialog` / `ConfirmDialog` (requires explicit reason on destructive/admin actions), `Drawer`, `BottomSheet` (`<= 3` snap points on `<768px`).

---

## 3. Live Analysis Specialized Components (`22` Modules — `Part 10.4`)

| Component | Responsibility & Inputs | Truthfulness / Technical Constraint |
| :--- | :--- | :--- |
| `LiveCameraViewport` | `<video playsinline muted autoplay>` + SVG/Canvas vector overlay layer | Aspect-locked container (`contain`); coordinates transformed uniformly from normalized `[0..1]` space so boxes/masks **never** drift on resize/fullscreen |
| `CameraSelector` | Enumerated `videoinput` list + facing-mode / capability summary | Never lists fake controls when `getCapabilities()` is empty |
| `CameraHardwareBadge` | Persistent `aria-live="polite"` hardware + privacy status bar | Shows `Camera Active / Off` + `Local Node / Browser` + `Frames Ephemeral` |
| `DetectionOverlayLayer` | Draws `BoundingBoxOverlay`, `SegmentationMaskLayer`, `TrackLabelPill`, `TrackTrailPath`, `MeasurementRulerOverlay` | Distinguishes classes via stroke dash + label + `#track_id`; dims & stamps `STALE` if `resultAge > staleAfterMs` |
| `TrackingStateBadge` | Displays `Stationary Bench` vs `Pass Counting` mode & active track warning | Prevents counting jitter on static specimens |
| `ConfidenceIndicator` | Score bar + explicit basis (`calibrated` vs `heuristic`) | Never claims calibrated probability without `P38` check |
| `FrameSchedulerTelemetry` | `Preview FPS`, `Inference FPS`, `Queue Depth (0/1)`, `Dropped Frames (superseded)` | Distinct rows; preview FPS never disguised as model FPS |
| `InferencePerformanceCard` | `E2E Latency p50/p95`, `Decode / Preprocess / Infer / Post ms`, Runtime EP | Real monotonic timing readouts (`tabular-nums`) |
| `CategoryCountList` & `LiveMetricTile` | Per-class `Current Frame`, `Active Tracks`, `Session Unique` counts | Separate columns/badges; never conflates repeated frame detections |
| `LiveEventTimeline` | Scrollable time-indexed milestones (`threshold_alert`, `quality_warning`, `snapshot`, `degraded`) | Debounced milestones, click selects snapshot/frame summary |
| `SessionControlBar` | `Start / Pause / Resume / Stop`, `Save Snapshot`, `Record Clip`, `Focus Mode (F)` | All primary controls `>= 40px` touch target (`44px` on mobile) |
| `RecordingStateBadge` | Only visible when `MediaRecorder` explicit clip recording is ON | Pulsing indicator respects `prefers-reduced-motion` |
| `SessionCompletionSummary` | Post-stop card: duration, pack/model hashes, saved snapshots link, Export CTA | Preserves immutable server-confirmed totals |
| `ConnectionWarningBanner` | Reconnecting / Worker Offline / Queue Saturated / Camera Disconnected banner | Includes Retry + fallback upload CTA |
| `ModelReadinessPill` | Warmup (`loading`), Active (`ready` / runtime provider), or Blocked (`licence/compat`) | Discloses `supports_live_input` status honestly |

---

## 4. Scientific, Data & Admin Components (`15` Modules — `Part 10.5`)

- **Imaging & Annotation:** `MediaImageViewer` (EXIF-respecting pan/zoom), `MediaVideoViewer`, `WipeCompareViewer` (restored vs original w/ metrology caution pill), `AnalysisCanvasViewer`, `SpatialAnnotationToolbar` (`Box`, `Polygon`, `Point`, `Measure`, `GrabCut Assist`), `CalibrationTargetCanvas`, `MeasurementResultsTable` (coordinate space + `± uncertainty`).
- **ML & Governance Visuals:** `ConfusionMatrixGrid`, `TrainingCurvesChart` (loss/accuracy/ECE SVG using `--cip-chart-1..6`), `DistributionHistogram`, `SingleNodeResourceGauges` (`CPU`, `Worker RSS / 2048 MB`, `Disk Free`, `runtime_resource_slots`), `AuditLogTable`, `OtelTraceExplorer`, `WorkerHealthPanel` (actual M5 single-node telemetry — never fake multi-node clusters).
