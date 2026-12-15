# CIP Redesign v2 — Screen Index & Completion Register

**Screens:** 172  |  **Frames (screen x viewport x theme):** 908  |  **Draft images on disk (none accepted):** 20  |  **Not started:** 888

Target sizes: Desktop `1440x1000` (compact `1280x900`), Tablet `1024x768`, Mobile `390x844` (compact `360x800`).  
Route status `existing` = route present in `apps/web/src/router.tsx`; `proposed` = new product surface, not yet implemented. Frame status is derived from files on disk.

## Frames by product area

| Area | Frames |
|---|---:|
| Public | 192 |
| Auth | 78 |
| Shell | 6 |
| Workspace | 42 |
| Live Analysis | 82 |
| Capture | 12 |
| Devices | 18 |
| Media | 48 |
| Task Packs | 18 |
| Analysis | 24 |
| Calibration | 36 |
| Review | 36 |
| Datasets | 48 |
| Models | 54 |
| Reports | 24 |
| Settings | 54 |
| Mobile | 24 |
| Admin | 112 |

## Screen index

| Screen | Name | Area | Route | Route status | Role | Viewports | States | Components used | User journey |
|---|---|---|---|---|---|---|---|---|---|
| PUB-01 | Main landing | Public | `/ and /landing` | existing | visitor | DESKTOP, MOBILE, TABLET | default,offline-node | PublicHeader, HeroLens, FeatureCards, IndustryStrip, WorkflowSteps, LivePreview, TrustCards, Footer | Journey A |
| PUB-02 | Platform overview | Public | `/platform` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, ArchitectureDiagram, SectionGrid, StatusPill, Footer | Supporting |
| PUB-03 | Live Analysis feature | Public | `/product/live-analysis` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, LiveCameraPreview, MetricStrip, CalloutBanner, Footer | Supporting |
| PUB-04 | AI Task Packs feature | Public | `/product/task-packs` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, PackCardGrid, SchemaPreview, Footer | Supporting |
| PUB-05 | Calibration and measurement | Public | `/product/calibration` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, CalibrationTargetCard, UncertaintyCallout, Footer | Supporting |
| PUB-06 | Media and evidence | Public | `/product/evidence` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, ProvenanceTimeline, IntegrityBadges, Footer | Supporting |
| PUB-07 | Reports and analytics | Public | `/product/reports` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, ChartContainer, ExportFormatGrid, Footer | Supporting |
| PUB-08 | Industry directory | Public | `/industries` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, IndustryCardGrid, FilterBar, Footer | Supporting |
| PUB-09 | Agriculture solution | Public | `/industries/agriculture` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, IndustryHero, WorkflowCard, LimitationsNotice, Footer | Supporting |
| PUB-10 | Manufacturing solution | Public | `/industries/manufacturing` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, IndustryHero, WorkflowCard, BatchTracePreview, Footer | Supporting |
| PUB-11 | Civil engineering solution | Public | `/industries/civil` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, IndustryHero, ScaleCalibrationCard, QualificationDisclaimer, Footer | Supporting |
| PUB-12 | Scientific research solution | Public | `/industries/research` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, IndustryHero, DatasetLineageCard, ReproducibleExportCard, Footer | Supporting |
| PUB-13 | Healthcare research solution | Public | `/industries/healthcare-research` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, IndustryHero, NonClinicalWarningBanner, WorkflowCard, Footer | Supporting |
| PUB-14 | Task Pack catalogue | Public | `/task-packs` | proposed | visitor | DESKTOP, MOBILE, TABLET | default,no-results | PublicHeader, SearchInput, FilterChips, PackCardGrid, EmptyState, Footer | Supporting |
| PUB-15 | Task Pack detail | Public | `/task-packs/:id` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, Breadcrumb, PackHeader, SchemaTable, LimitationsList, Footer | Supporting |
| PUB-16A | Docs home | Public | `/docs` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, SearchInput, GuideCategoryGrid, QuickLinks, Footer | Supporting |
| PUB-16B | Docs article | Public | `/docs/:slug` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, DocsSidebar, CodeBlock, CalloutBanner, TableOfContents, Footer | Supporting |
| PUB-17 | Security and data ownership | Public | `/security` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, SecurityPostureGrid, TrustCallout, Footer | Supporting |
| PUB-18 | Pricing and licensing | Public | `/licensing` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, LicenceComparisonTable, OpenSourceNotice, Footer | Supporting |
| PUB-19A | About | Public | `/about` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, MissionSection, HardwareTargetCard, Footer | Supporting |
| PUB-19B | Contact | Public | `/contact` | proposed | visitor | DESKTOP, MOBILE, TABLET | default,validation-error,success | PublicHeader, TextInput, Textarea, PrimaryButton, Toast, Footer | Supporting |
| PUB-20A | Privacy policy | Public | `/legal/privacy` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, LegalArticle, TableOfContents, Footer | Supporting |
| PUB-20B | Terms of use | Public | `/legal/terms` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, LegalArticle, TableOfContents, Footer | Supporting |
| PUB-20C | Data retention info | Public | `/legal/retention` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, LegalArticle, RetentionSummaryTable, Footer | Supporting |
| PUB-20D | Licence information | Public | `/legal/licences` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, LegalArticle, DependencyLicenceTable, Footer | Supporting |
| PUB-20E | Privacy preferences | Public | `/legal/preferences` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | PublicHeader, Toggle, ConfirmationCard, Footer | Supporting |
| PUB-21 | Status page | Public | `/status` | proposed | visitor | DESKTOP, MOBILE, TABLET | healthy,degraded | PublicHeader, LocalNodeStatusBanner, ComponentStatusList, Footer | Supporting |
| PUB-22A | Error 404 | Public | `*` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | ErrorIllustration, PrimaryButton, SecondaryButton | Supporting |
| PUB-22B | Error 500 | Public | `*` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | ErrorIllustration, WarningBanner, RetryButton | Supporting |
| PUB-22C | Offline | Public | `*` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | OfflineIllustration, OfflineStatusBanner, ActionButton | Supporting |
| PUB-22D | Maintenance | Public | `*` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | StatusIllustration, NoticeCard, StatusLink | Supporting |
| PUB-22E | Unsupported browser | Public | `*` | proposed | visitor | DESKTOP, MOBILE, TABLET | default | WarningIllustration, BrowserRequirementsList | Supporting |
| AUTH-01 | Sign in | Auth | `/login` | existing | visitor | DESKTOP, MOBILE, TABLET | invalid-credentials,node-unavailable,loading | SplitLayout, BrandMark, TextInput, PasswordInput, PrimaryButton, NodeStatusPill | Journey A |
| AUTH-02 | Create first workspace / initial owner | Auth | `/create-workspace` | existing | first-owner | DESKTOP, MOBILE, TABLET | validation,not-eligible,success | SplitLayout, BrandMark, TextInput, PasswordInput, PromiseCard, ValidationAlert | Journey A |
| AUTH-03A | Onboarding welcome and workflow | Auth | `/setup` | existing | owner | DESKTOP, MOBILE, TABLET | default | StepHeader, RadioCardGroup, WorkspaceSnapshotCard, PrimaryButton | Journey A |
| AUTH-03B | Onboarding camera and device | Auth | `/setup` | proposed | owner | DESKTOP, MOBILE, TABLET | default | StepHeader, CameraSourceCard, QrPreviewCard, SkipButton | Journey A |
| AUTH-03C | Onboarding project and Task Pack | Auth | `/setup` | proposed | owner | DESKTOP, MOBILE, TABLET | default | StepHeader, TextInput, Select, PackSelectorCard, PrimaryButton | Journey A |
| AUTH-03D | Onboarding completion | Auth | `/setup` | proposed | owner | DESKTOP, MOBILE, TABLET | default | StepHeader, ChecklistSummary, PrimaryButton | Journey A |
| AUTH-04 | Account recovery disclosure | Auth | `/login modal` | existing | visitor | DESKTOP, MOBILE, TABLET | unavailable-path | Modal, WarningBanner, CommandHint, CloseButton | Supporting |
| AUTH-05A | Access denied | Auth | `*` | proposed | any | DESKTOP, MOBILE, TABLET | default | FeedbackState, StatusPill, SecondaryButton | Supporting |
| AUTH-05B | Session expired | Auth | `*` | proposed | any | DESKTOP, MOBILE, TABLET | default | FeedbackState, WarningBanner, SignInButton | Supporting |
| AUTH-05C | Account disabled | Auth | `*` | proposed | any | DESKTOP, MOBILE, TABLET | default | FeedbackState, DangerBanner, AdminContactNote | Supporting |
| AUTH-05D | Workspace access removed | Auth | `*` | proposed | any | DESKTOP, MOBILE, TABLET | default | FeedbackState, WorkspaceSwitcher, HomeButton | Supporting |
| AUTH-05E | Device revoked | Auth | `*` | proposed | any | DESKTOP, MOBILE, TABLET | default | FeedbackState, DangerBanner, PairDeviceButton | Supporting |
| AUTH-05F | Reauthentication required | Auth | `*` | proposed | any | DESKTOP, MOBILE, TABLET | default | Modal, PasswordInput, PrimaryButton | Supporting |
| SHELL-01 | Desktop shell | Shell | `all` | existing | any | DESKTOP | expanded,command-palette,offline-banner | Sidebar, WorkspaceSwitcher, TopBar, Breadcrumb, SearchInput, ThemeToggle, UserMenu | All Journeys |
| SHELL-02 | Compact and tablet shell | Shell | `all` | proposed | any | TABLET | collapsed,drawer | CollapsedSidebar, DrawerNav, TopBar, SearchInput, ThemeToggle | All Journeys |
| SHELL-03 | Mobile PWA shell | Shell | `all` | proposed | any | MOBILE | bottom-nav,more-menu,bottom-sheet | MobileHeader, BottomNavigation, MoreDrawer, BottomSheet | All Journeys |
| PWA-01 | Workspace overview | Workspace | `/overview` | existing | member | DESKTOP, MOBILE, TABLET | loading,empty,degraded,normal | Sidebar, TopBar, MetricCardGrid, DataTable, LocalNodeCard, ActivityFeed, ChartContainer | Journey A, B, E |
| PWA-02 | Project list | Workspace | `/projects` | existing | member | DESKTOP, MOBILE, TABLET | empty,filtered-empty,read-only | SearchInput, FilterChips, ProjectTable, ProjectCardGrid, NewProjectButton, EmptyState | Supporting |
| PWA-03A | New project wizard identity | Workspace | `/projects modal` | proposed | member | DESKTOP, MOBILE, TABLET | validation | Modal, StepIndicator, TextInput, Select, DomainRadioCards | Supporting |
| PWA-03B | New project wizard Task Pack and units | Workspace | `/projects modal` | proposed | member | DESKTOP, MOBILE, TABLET | default | Modal, StepIndicator, PackSelector, UnitSelect, PrecisionRadioGroup | Supporting |
| PWA-03C | New project wizard review | Workspace | `/projects modal` | proposed | member | DESKTOP, MOBILE, TABLET | default | Modal, StepIndicator, SummaryList, MemberAccessPreview, PrimaryButton | Supporting |
| PWA-04 | Project detail overview | Workspace | `/projects/$projectId` | existing | member | DESKTOP, MOBILE, TABLET | loading,partial | PageHeader, Tabs, MetricCardGrid, PipelineFunnel, MediaThumbnailStrip, ReadinessPanel | Journey D, E |
| PWA-05 | Project settings | Workspace | `/projects/$projectId` | proposed | admin | DESKTOP, MOBILE, TABLET | delete-confirm | Tabs, FormSection, Select, MemberTable, DangerZoneCard, ConfirmationDialog | Supporting |
| LIVE-01 | Live launch | Live Analysis | `/live` | proposed | member | DESKTOP, MOBILE, TABLET | default,permission-not-requested | Sidebar, TopBar, CameraList, PairedDeviceList, PackSelector, SessionHistoryTable, PermissionCallout | Journey B |
| LIVE-02 | Camera and Task Pack configuration | Live Analysis | `/live/setup` | proposed | member | DESKTOP, MOBILE, TABLET | preflight-fail,preflight-pass | CameraConfigForm, PackConfigPanel, PreflightChecklist, CalibrationSelector, PrimaryButton | Journey B |
| LIVE-03 | Live workspace | Live Analysis | `/live/session/:id` | proposed | member | DESKTOP, MOBILE, TABLET | running,delayed | Sidebar, TopBar, ControlRail, LiveCameraFrame, BoundingBoxOverlay, LiveStatsPanel, TimelineBar, TechnicalMetricStrip | Journey B |
| LIVE-04 | Live workspace dark focus | Live Analysis | `/live/session/:id` | proposed | member | DESKTOP | dark-focus,running | DarkSidebar, TopBar, ControlRail, LiveCameraFrame, HighContrastOverlay, LiveStatsPanel, TimelineBar, TechnicalMetricStrip | Journey B |
| LIVE-05 | Live workspace mobile portrait | Live Analysis | `/live/session/:id` | proposed | member | MOBILE | portrait,bottom-sheet | MobileHeader, FullBleedCamera, CompactCountStrip, PauseStopControls, BottomSheet | Journey B |
| LIVE-06 | Camera permission denied | Live Analysis | `/live` | proposed | member | DESKTOP, MOBILE, TABLET | default | WarningBanner, RecoveryGuideList, FileImportFallbackButton | Journey B |
| LIVE-07 | Camera disconnected | Live Analysis | `/live` | proposed | member | DESKTOP, MOBILE, TABLET | default | DangerBanner, SourceStatusPill, RetryButton, CameraSwitchSelect | Journey B |
| LIVE-08 | Model not ready | Live Analysis | `/live` | proposed | member | DESKTOP, MOBILE, TABLET | default | WarningBanner, ModelCompatibilityList, RecoveryActions | Journey B |
| LIVE-09 | Low light and poor focus | Live Analysis | `/live` | proposed | member | DESKTOP, MOBILE, TABLET | default | QualityAlertOverlay, MetricChip, QualityGuidancePanel | Journey B |
| LIVE-10 | Paused session | Live Analysis | `/live` | proposed | member | DESKTOP, MOBILE, TABLET | default | PausedFrameOverlay, StatusPill, ElapsedTimer, ResumeButton, FinishButton | Journey B |
| LIVE-11 | Reconnecting session | Live Analysis | `/live` | proposed | member | DESKTOP, MOBILE, TABLET | default | ReconnectBanner, StaleDataIndicator, BufferCounter | Journey B |
| LIVE-12 | Live event detail | Live Analysis | `/live drawer` | proposed | member | DESKTOP, MOBILE, TABLET | default | Drawer, SnapshotPreview, BoundingBoxOverlay, ConfidenceIndicator, MeasurementTag | Journey B |
| LIVE-13 | Session completion summary | Live Analysis | `/live/session/:id/summary` | proposed | member | DESKTOP, MOBILE, TABLET | default | SummaryHeader, CategoryChart, SnapshotGrid, QualityWarningsList, ExportActionBar | Journey B |
| LIVE-14 | Session history | Live Analysis | `/live/sessions` | proposed | member | DESKTOP, MOBILE, TABLET | empty,filtered-empty | SearchInput, FilterBar, SessionDataTable, Pagination | Journey B |
| LIVE-15 | Session detail and replay | Live Analysis | `/live/sessions/:id` | proposed | member | DESKTOP, MOBILE, TABLET | no-retained-frames | MediaPlayer, Timeline, DetectionEventList, MetricsChart, ExportButton | Journey B |
| CAP-01 | Capture studio | Capture | `/capture` | existing | member | DESKTOP, MOBILE, TABLET | permission-denied,saved | CameraViewport, DeviceSelect, CaptureModeToggle, ShutterButton, QualityCheckPanel, PilotMetadataForm | Journey C |
| CAP-02 | Capture settings | Capture | `/capture` | proposed | member | DESKTOP, MOBILE, TABLET | default | Modal, ResolutionSelect, FrameRateSelect, StorageModeRadio | Supporting |
| DEV-01 | Device management | Devices | `/devices` | existing | member | DESKTOP, MOBILE, TABLET | empty,revoked | DeviceTable, StatusPill, RevokeButton, TransferSummaryList | Journey C |
| DEV-02 | Desktop pairing | Devices | `/devices` | existing | member | DESKTOP, MOBILE, TABLET | active,expired | QrCodeCard, PairingCodeChip, CountdownTimer, SecurityExplanationCard | Journey C |
| DEV-03 | Transfer monitor | Devices | `/devices` | existing | member | DESKTOP, MOBILE, TABLET | interrupted,resumed | TransferQueueTable, ProgressBar, ChecksumBadge, RetryButton, ResumeButton | Journey C, J |
| MEDIA-01 | Media library | Media | `/projects/$projectId/media` | existing | member | DESKTOP, MOBILE, TABLET | empty,bulk-select,drawer | FilterChips, SearchInput, MediaGrid, AssetInspectorDrawer, Pagination | Journey C, D, J |
| MEDIA-02 | Import media | Media | `/projects/$projectId/media` | existing | member | DESKTOP, MOBILE, TABLET | uploading,failed,offline-pending | Modal, Dropzone, UploadQueueList, ProgressBar, ChecksumStatus, RetryButton | Journey D |
| MEDIA-03 | Asset detail and integrity | Media | `/projects/$projectId/media/$assetId` | existing | member | DESKTOP, MOBILE, TABLET | verified,legacy-unverified,mismatch | MediaViewer, HashVerificationCard, OriginalBadge, DerivativeList, BlockerTable | Journey D |
| MEDIA-04 | Image viewer | Media | `/projects/$projectId/media/$assetId` | proposed | member | DESKTOP, MOBILE, TABLET | default | FullScreenViewer, ZoomToolbar, MetadataPanel, OverlayToggle | Supporting |
| MEDIA-05 | Video viewer | Media | `/projects/$projectId/media/$assetId` | proposed | member | DESKTOP, MOBILE, TABLET | default | VideoPlayer, FrameStepper, Timeline, SnapshotStrip | Supporting |
| MEDIA-06 | Quality assessment | Media | `/projects/$projectId/media/$assetId/quality` | existing | member | DESKTOP, MOBILE, TABLET | pass,warn,fail | QualityMetricCards, SharpnessGauge, WarningBanner, NextActionBar | Supporting |
| MEDIA-07 | Restoration workspace | Media | `/projects/$projectId/quality` | existing | member | DESKTOP, MOBILE, TABLET | derivative-caution | WipeCompareViewer, ZoomToolbar, RestorationProfileSelect, DerivativeCautionBanner | Supporting |
| MEDIA-08 | Retention and deletion | Media | `/projects/$projectId/media/$assetId` | existing | admin | DESKTOP, MOBILE, TABLET | legal-hold,delete-blocked,tombstone | RetentionPolicyCard, LegalHoldBadge, BlockerList, DestructiveConfirmDialog | Supporting |
| TASK-01 | Task Pack catalogue | Task Packs | `/projects/$projectId/task-packs` | existing | member | DESKTOP, MOBILE, TABLET | empty,no-results | CategoryRail, SearchInput, PackCardGrid, LicenceBadge, CpuReadyBadge | Journey D |
| TASK-02 | Task Pack detail | Task Packs | `/projects/$projectId/task-packs` | proposed | member | DESKTOP, MOBILE, TABLET | default | PackHeader, SchemaViewer, ModelDependencyList, LimitationsCard, HistoryTable | Journey D |
| TASK-03 | Task Pack configuration | Task Packs | `/projects/$projectId/analyze` | existing | member | DESKTOP, MOBILE, TABLET | validation | SchemaForm, NumberInput, UnitInput, Slider, ValidationSummary | Journey D |
| ANALYSIS-01 | Analysis setup wizard | Analysis | `/projects/$projectId/analyze` | existing | member | DESKTOP, MOBILE, TABLET | calibration-required | StepWizard, MediaSelector, PackSelector, CalibrationSelect, SampleBatchInputs, SubmitButton | Journey D |
| ANALYSIS-02 | Job queue | Analysis | `/projects/$projectId/analyze` | existing | member | DESKTOP, MOBILE, TABLET | empty,queue-full | QueueTable, StatusPill, ProgressBar, WorkerStatusBanner, RetryCancelActions | Journey D |
| ANALYSIS-03 | Job detail | Analysis | `/projects/$projectId/analyze` | proposed | member | DESKTOP, MOBILE, TABLET | failed,running | JobMetadataCard, StageTimeline, LogViewer, ResultLinkCard | Journey D |
| ANALYSIS-04 | Analysis history | Analysis | `/projects/$projectId/analyze` | proposed | member | DESKTOP, MOBILE, TABLET | default | FilterBar, ComparisonSelect, HistoryTable, Pagination | Supporting |
| CAL-01 | Calibration manager | Calibration | `/projects/$projectId/calibrate` | existing | member | DESKTOP, MOBILE, TABLET | empty,expired | ThreeColumnLayout, ProfileList, TargetCanvas, SolveMetricsPanel, QualificationCard | Journey E |
| CAL-02 | New calibration wizard | Calibration | `/projects/$projectId/calibrate` | proposed | member | DESKTOP, MOBILE, TABLET | default | Modal, StepWizard, CameraSelect, MethodRadioGroup, ImageUploader | Journey E |
| CAL-03 | Calibration canvas | Calibration | `/projects/$projectId/calibrate` | proposed | member | DESKTOP, MOBILE, TABLET | default | InteractiveCanvas, TargetPointOverlay, ZoomToolbar, FrameAcceptList | Journey E |
| CAL-04 | Reference scale calibration | Calibration | `/projects/$projectId/calibrate` | existing | member | DESKTOP, MOBILE, TABLET | default | ScaleCanvas, PointPairMarkers, UnitInput, PlanarNoteBanner | Journey E |
| CAL-05 | Calibration profile detail | Calibration | `/projects/$projectId/calibrate` | proposed | member | DESKTOP, MOBILE, TABLET | drift-warning | ProfileMetadataCard, ErrorMetricsTable, DriftWarningBanner, RevokeButton | Journey E |
| CAL-06 | Measurement workspace | Calibration | `/projects/$projectId/calibrate` | existing | member | DESKTOP, MOBILE, TABLET | pixel-only,calibrated | MeasurementCanvas, PixelVsPhysicalChip, UncertaintyDisplay, MeasurementsTable | Journey E |
| REV-01 | Review queue | Review | `/projects/$projectId/review` | existing | member | DESKTOP, MOBILE, TABLET | empty | PriorityQueueList, FilterBar, QuickPreviewPane, StatusPill | Journey F |
| REV-02 | Result review workspace | Review | `/projects/$projectId/review` | existing | member | DESKTOP, MOBILE, TABLET | read-only | VisualCanvasViewer, OverlayControls, PredictionVsApprovedCard, Timeline | Journey D, F |
| REV-03 | Human correction | Review | `/projects/$projectId/review` | proposed | member | DESKTOP, MOBILE, TABLET | default | AnnotationCanvas, CountDeltaEditor, ForeignObjectToggle, RationaleInput | Journey F |
| REV-04 | Result lineage | Review | `/projects/$projectId/results/$resultId` | existing | member | DESKTOP, MOBILE, TABLET | missing-evidence | EvidenceChainTimeline, SourceHashCard, ModelDeploymentCard, DecisionCard | Journey F |
| REV-05 | Review history | Review | `/projects/$projectId/results/$resultId` | proposed | member | DESKTOP, MOBILE, TABLET | default | AuditTimeline, ReviewerChip, DiffBadge, RationaleCard | Journey F |
| REV-06 | Collaboration | Review | `/projects/$projectId/review` | existing | member | DESKTOP, MOBILE, TABLET | conflict | PresenceAvatars, CommentThread, DraftWarningBanner, ConflictResolveModal | Journey F |
| DATA-01 | Dataset studio | Datasets | `/projects/$projectId/datasets` | existing | member | DESKTOP, MOBILE, TABLET | empty | DatasetList, SnapshotCard, LeakageSplitChart, EligibilityBar | Journey G |
| DATA-02 | Dataset detail | Datasets | `/projects/$projectId/datasets` | proposed | member | DESKTOP, MOBILE, TABLET | default | AssetGrid, ExclusionTable, ClassDistributionChart, VersionList | Journey G |
| DATA-03 | Annotation studio | Datasets | `/projects/$projectId/datasets/$datasetId/annotate` | existing | member | DESKTOP, MOBILE, TABLET | read-only | ThreePanelCanvas, ClassRail, DrawingToolbar, RegionInspector, GrabCutButton | Journey G |
| DATA-04 | Annotation review | Datasets | `/projects/$projectId/datasets` | proposed | admin | DESKTOP, MOBILE, TABLET | default | PendingList, SplitCompareCanvas, ApproveRejectBar, NotesInput | Journey G |
| DATA-05 | Dataset authorisation | Datasets | `/projects/$projectId/datasets` | existing | admin | DESKTOP, MOBILE, TABLET | withdrawn | AuthorizationTable, EligibilityBadge, WithdrawalEventModal, AuditBanner | Journey G |
| DATA-06 | Duplicate review | Datasets | `/projects/$projectId/datasets` | existing | member | DESKTOP, MOBILE, TABLET | default | SideBySideCompare, SimilarityScoreChip, ResolveActionGroup | Journey G |
| DATA-07 | Dataset versions and snapshot | Datasets | `/projects/$projectId/datasets` | existing | member | DESKTOP, MOBILE, TABLET | locked | VersionTable, Sha256Chip, SplitRatioBars, PublishLockButton | Journey G |
| DATA-08 | Dataset import and export | Datasets | `/projects/$projectId/datasets` | existing | member | DESKTOP, MOBILE, TABLET | validation-error | CocoImportDropzone, SchemaValidationAlert, ExportFormatSelect, ProgressBar | Journey G |
| MODEL-01 | Training experiment | Models | `/projects/$projectId/training` | existing | member | DESKTOP, MOBILE, TABLET | default | DatasetVersionSelect, ArchitectureSelect, HyperparameterForm, ResourceBudgetBar | Journey H |
| MODEL-02 | Training monitor | Models | `/projects/$projectId/training` | existing | member | DESKTOP, MOBILE, TABLET | running,cancelled | EpochProgressCard, LossAccuracyChart, ResourceMeter, LogStream, CancelButton | Journey H |
| MODEL-03 | Training results | Models | `/projects/$projectId/training` | existing | member | DESKTOP, MOBILE, TABLET | default | MetricsSummary, ConfusionMatrix, FailureCaseGallery, LimitationsNotice | Journey H |
| MODEL-04 | Model registry | Models | `/projects/$projectId/models` | existing | member | DESKTOP, MOBILE, TABLET | empty | ModelTable, LifecyclePill, QualificationPill, SignatureBadge, ActionMenu | Journey H |
| MODEL-05 | Model detail and card | Models | `/projects/$projectId/models` | proposed | member | DESKTOP, MOBILE, TABLET | default | StructuredModelCard, ProvenanceHashes, WilsonCiSummary, CompatibilityTable | Journey H |
| MODEL-06 | Model comparison | Models | `/projects/$projectId/models` | existing | member | DESKTOP, MOBILE, TABLET | default | SideBySideComparisonTable, MetricDeltaChip, CalibrationCurveChart | Journey H |
| MODEL-07 | Model governance | Models | `/projects/$projectId/models` | existing | admin | DESKTOP, MOBILE, TABLET | rejected | ApprovalChecklist, SignedWeightBadge, ApproveRejectDrawer, RationaleInput | Journey H |
| MODEL-08 | Model deployment | Models | `/projects/$projectId/deployments` | existing | admin | DESKTOP, MOBILE, TABLET | healthy,rolled-back | ActiveDeploymentBanner, KpiRow, RuntimeConfigCard, RollbackConfirmButton | Journey H |
| MODEL-09 | Deployment events | Models | `/projects/$projectId/deployments` | existing | admin | DESKTOP, MOBILE, TABLET | default | DeploymentEventTable, TransitionBadge, ActorTimestampColumn | Journey H |
| REP-01 | Reports overview | Reports | `/reports` | existing | member | DESKTOP, MOBILE, TABLET | empty | SearchInput, FilterBar, ReportTable, FormatBadge, DownloadAction | Supporting |
| REP-02 | Report builder | Reports | `/reports` | proposed | member | DESKTOP, MOBILE, TABLET | default | ResultMultiSelect, SectionToggleList, PaperPreview, GenerateButton | Supporting |
| REP-03 | Report viewer | Reports | `/reports` | existing | member | DESKTOP, MOBILE, TABLET | draft,approved | ReportPaperCanvas, ApprovedWatermark, ProvenanceTable, MeasurementTable, PrintDownloadBar | Journey F |
| REP-04 | Export configuration | Reports | `/reports` | existing | member | DESKTOP, MOBILE, TABLET | progress,failed | Modal, FormatRadioCards, RedactionToggle, ExportProgressCard | Supporting |
| SET-01 | Workspace settings | Settings | `/settings` | existing | admin | DESKTOP, MOBILE, TABLET | default | SettingsSubNav, WorkspaceForm, UnitLocaleSelect, SaveBar | Supporting |
| SET-02 | Workspace members | Settings | `/settings/team` | existing | admin | DESKTOP, MOBILE, TABLET | invite-modal | SettingsSubNav, MembersTable, RoleSelect, InviteMemberModal | Supporting |
| SET-03 | Permissions matrix | Settings | `/settings/team` | existing | admin | DESKTOP, MOBILE, TABLET | default | PolicyMatrixTable, RoleHeaderRow, PermissionCheckIcons | Supporting |
| SET-04 | Security and audit | Settings | `/settings/security` | existing | admin | DESKTOP, MOBILE, TABLET | restricted | PostureBanner, PolicySummaryCards, AuditEventTable, FilterBar | Supporting |
| SET-05 | Personal profile | Settings | `/settings` | proposed | any | DESKTOP, MOBILE, TABLET | default | ProfileForm, AvatarUpload, ThemeToggle, ActiveSessionList | Supporting |
| SET-06 | Notification centre | Settings | `/notifications` | proposed | any | DESKTOP, MOBILE, TABLET | empty | NotificationFeed, FilterTabs, MarkReadButton, PreferencesLink | Supporting |
| SET-07 | Offline and sync centre | Settings | `/settings/sync` | proposed | any | DESKTOP, MOBILE, TABLET | conflict | OfflineStatusBanner, OutboxQueueTable, ConflictResolutionModal, StorageQuotaBar | Journey J |
| SET-08 | Local node operations | Settings | `/settings/node` | existing | admin | DESKTOP, MOBILE, TABLET | healthy,worker-disconnected | NodeHeroBanner, ResourceKpiGrid, QueueStatusCard, BackupActionCard | Supporting |
| SET-09 | Diagnostics and traces | Settings | `/settings/node` | existing | admin | DESKTOP, MOBILE, TABLET | default | TraceSearchInput, TraceTimeline, LogViewer, CopyIdentifierButton | Supporting |
| MOB-01 | Companion home | Mobile | `/pair` | existing | device | MOBILE | connected,revoked | MobileHeader, ActiveProjectCard, QuickActionGrid, RecentTransferList, BottomNav | Journey C |
| MOB-02 | Secure pairing | Mobile | `/pair` | existing | device | MOBILE | expired | QrScannerFrame, ManualCodeInput, HttpsWarningBanner, ConnectButton | Journey C |
| MOB-03 | Mobile live camera | Mobile | `/pair` | existing | device | MOBILE | portrait,landscape | FullScreenViewfinder, QualityHintPill, SampleIdChip, ShutterButton, QueueBadge | Journey C |
| MOB-04 | Mobile Live Analysis | Mobile | `/live` | proposed | device | MOBILE | portrait,landscape | FullBleedCamera, CompactOverlayLabels, LiveCountStrip, PauseStopBar, BottomSheet | Journey B |
| MOB-05 | Transfer review | Mobile | `/pair` | existing | device | MOBILE | progress,error | TargetProjectBanner, FileTransferList, IntegrityBadge, TransferProgressBar, RetryButton | Journey C |
| MOB-06 | Transfer history | Mobile | `/pair` | proposed | device | MOBILE | default | FilterChips, TransferHistoryList, ResumeButton | Supporting |
| MOB-07 | Permissions and settings | Mobile | `/pair` | proposed | device | MOBILE | default | PermissionRowList, NodeConnectionCard, StorageStatusBar | Supporting |
| MOB-08A | Mobile camera denied | Mobile | `/pair` | proposed | device | MOBILE | default | ErrorIllustration, PermissionGuide, FilePickerFallback | Supporting |
| MOB-08B | Pairing expired | Mobile | `/pair` | proposed | device | MOBILE | default | WarningCard, CountdownExpiredBadge, RePairButton | Supporting |
| MOB-08C | Node unavailable | Mobile | `/pair` | proposed | device | MOBILE | default | OfflineBanner, EndpointCheckCard, RetryButton | Journey J |
| MOB-08D | Storage insufficient | Mobile | `/pair` | proposed | device | MOBILE | default | StorageWarningCard, QuotaMeter, ClearCacheAction | Supporting |
| MOB-08E | Offline mode | Mobile | `/pair` | proposed | device | MOBILE | default | OfflineModeBanner, LocalQueueSummary, SyncWhenOnlineNote | Journey J |
| ADM-01 | Admin entry and reauth | Admin | `/admin` | proposed | owner | DESKTOP, TABLET | access-denied,expired | AdminIdentityBadge, ReauthModal, PermissionDeniedCard | Journey I |
| ADM-02 | Admin overview | Admin | `/admin` | proposed | owner | DESKTOP, TABLET | degraded | AdminSidebar, AdminTopBar, KpiRow, ResourceGaugeGrid, AlertsPanel, EventList, IllustrativeTag | Journey I |
| ADM-03 | User management | Admin | `/admin/users` | proposed | owner | DESKTOP, TABLET | empty,filtered-empty | AdminSidebar, SearchInput, FilterBar, UserTable, RoleBadge, ActionMenu | Journey I |
| ADM-04 | User detail | Admin | `/admin/users/:id` | proposed | owner | DESKTOP, TABLET | default | ProfileHeader, MembershipTable, DeviceList, SecurityEventTimeline | Journey I |
| ADM-05 | Invitations | Admin | `/admin/invitations` | proposed | owner | DESKTOP, TABLET | default | InviteForm, PendingInvitesTable, ExpiryBadge, RevokeButton | Journey I |
| ADM-06 | Workspace management | Admin | `/admin/workspaces` | proposed | owner | DESKTOP, TABLET | default | WorkspaceTable, StorageBar, OwnerChip, StatusPill | Journey I |
| ADM-07 | Workspace detail | Admin | `/admin/workspaces/:id` | proposed | owner | DESKTOP, TABLET | default | WorkspaceHeader, Tabs, MemberTable, DeploymentList, RetentionSummary | Journey I |
| ADM-08 | Role and permission matrix | Admin | `/admin/roles` | proposed | owner | DESKTOP, TABLET | default | PolicyMatrix, ScopeBadges, AuditChangeLog | Journey I |
| ADM-09 | Global Task Packs | Admin | `/admin/task-packs` | proposed | owner | DESKTOP, TABLET | empty | GlobalPackTable, VersionBadge, LicenceStatusPill, CompatibilityChip | Journey I |
| ADM-10 | Task Pack manifest review | Admin | `/admin/task-packs/:id` | proposed | owner | DESKTOP, TABLET | validation-failed | ManifestJsonViewer, SchemaPanel, LicenceCheckCard, ApproveRejectButtons | Journey I |
| ADM-11 | Task Pack registration | Admin | `/admin/task-packs/new` | proposed | owner | DESKTOP, TABLET | licence-violation | RegistrationWizard, ManifestUploader, SandboxConstraintNotice, SubmitButton | Journey I |
| ADM-12 | Global model registry | Admin | `/admin/models` | proposed | owner | DESKTOP, TABLET | empty | GlobalModelTable, SignatureStatusBadge, QualificationPill, DeploymentTag | Journey I |
| ADM-13 | Model review and approval | Admin | `/admin/models/:id` | proposed | owner | DESKTOP, TABLET | synthetic-only-blocked | ModelCardPanel, EvaluationEvidenceTable, SigningKeyVerifier, ApprovalDrawer | Journey I |
| ADM-14 | Deployment operations | Admin | `/admin/deployments` | proposed | owner | DESKTOP, TABLET | failed | DeploymentTable, HealthIndicator, EventDrawer, RollbackDialog | Journey I |
| ADM-15 | Dataset governance | Admin | `/admin/datasets` | proposed | owner | DESKTOP, TABLET | withdrawn | GlobalDatasetTable, SnapshotHashChip, AuthorizationComplianceStatus | Journey I |
| ADM-16 | Device administration | Admin | `/admin/devices` | proposed | owner | DESKTOP, TABLET | default | GlobalDeviceTable, SessionStatePill, RevokeConfirmDialog | Journey I |
| ADM-17 | System health | Admin | `/admin/system` | proposed | owner | DESKTOP, TABLET | degraded | InfrastructureCards, CpuMemoryCharts, SlotOccupancyMeter, DegradedAlertBanner | Journey I |
| ADM-18 | Worker and job operations | Admin | `/admin/jobs` | proposed | owner | DESKTOP, TABLET | slot-unavailable | WorkerHeartbeatCard, GlobalJobQueueTable, SlotCapacityWarning, RetryCancelControls | Journey I |
| ADM-19 | Storage and media administration | Admin | `/admin/storage` | proposed | owner | DESKTOP, TABLET | default | StorageBreakdownBar, LegalHoldCountCard, BlockerAuditTable, CleanupHistory | Journey I |
| ADM-20 | Backup and recovery | Admin | `/admin/backup` | proposed | owner | DESKTOP, TABLET | restore-confirm | BackupStatusCard, RecoveryPointsTable, ChecksumStatus, DestructiveRestoreConfirmModal | Journey I |
| ADM-21 | Audit explorer | Admin | `/admin/audit` | proposed | owner | DESKTOP, TABLET | empty | ImmutableLogBadge, FilterBar, DenseAuditTable, EventDetailDrawer | Journey I |
| ADM-22 | Diagnostics and traces | Admin | `/admin/diagnostics` | proposed | owner | DESKTOP, TABLET | default | TraceLookupBar, TimeRangeSelect, ComponentSeverityFilter, TraceDetailPanel | Journey I |
| ADM-23 | Security and policy | Admin | `/admin/security` | proposed | owner | DESKTOP, TABLET | default | PolicyCards, SigningPolicyToggle, RetentionConfigSummary, AuditStatusBadge | Journey I |
| ADM-24 | Global configuration | Admin | `/admin/config` | proposed | owner | DESKTOP, TABLET | unsaved,invalid | ConfigSourceTable, ConcurrencyInputs, ValidationAlert, RestartNoticeBanner | Supporting |
| ADM-25 | Feature flags | Admin | `/admin/flags` | proposed | owner | DESKTOP, TABLET | default | FeatureFlagTable, EnvironmentBadge, ToggleSwitch, ConfirmationDialog | Supporting |
| ADM-26 | Alerts and incidents | Admin | `/admin/incidents` | proposed | owner | DESKTOP, TABLET | default | AlertSeverityTabs, IncidentList, AcknowledgeButton, ResolutionNotesDrawer | Supporting |
| ADM-27 | Admin profile | Admin | `/admin/profile` | proposed | owner | DESKTOP, TABLET | default | AdminProfileCard, ThemeToggle, SessionSecurityList, NotificationPrefs | Supporting |
| ADM-28 | Admin empty and restricted states | Admin | `/admin/*` | proposed | owner | DESKTOP, TABLET | action-blocked,recovery-required | AdminEmptyStateGrid, PermissionDeniedPanel, RecoveryRequiredBanner | Supporting |
