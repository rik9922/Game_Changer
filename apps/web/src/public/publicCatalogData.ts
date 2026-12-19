export interface PublicTaskPackParam {
  name: string;
  type: string;
  constraints: string;
}

export interface PublicTaskPackSpec {
  id: string;
  version: string;
  availableVersions?: string[];
  displayName: string;
  domain: string;
  adapter: string;
  description: string;
  coverImage: string;
  liveReadiness: 'Live Supported' | 'Batch Only';
  licence: string;
  thirdPartyNotices: string[];
  calibrationRequirement: string;
  intendedUse: string[];
  nonGoals: string[];
  limitations: string[];
  parameters: PublicTaskPackParam[];
}

export const PUBLIC_TASK_PACKS: PublicTaskPackSpec[] = [
  {
    id: 'particle-inspection',
    version: '0.1.0',
    displayName: 'Particle & Material Inspection (Classical OpenCV Baseline)',
    domain: 'materials',
    adapter: 'opencv_particle_watershed',
    description:
      'Controlled dry granular visible particle counting, watershed instance separation, 2D size/shape analysis, optional planar calibration sizing, and distinguishable foreign-object detection.',
    coverImage: '/assets/task-packs/particle-inspection.png',
    liveReadiness: 'Live Supported',
    licence: 'MIT',
    thirdPartyNotices: ['OpenCV (Apache-2.0)', 'NumPy (BSD-3-Clause)'],
    calibrationRequirement: 'Optional for planar_mm (defaults to pixel coordinates)',
    intendedUse: [
      'Counting and 2D size/shape distribution of visible dry granular particles on a contrasting matte tray',
      'Detection of one visually distinguishable foreign-object class with human-in-the-loop correction support'
    ],
    nonGoals: [
      'Chemical, mineral, or elemental composition identification',
      'Weight, mass, or purity-by-mass estimation from a single 2D image',
      'Counting occluded or hidden particles beneath surface grains'
    ],
    limitations: [
      '2D visible surface analysis only; hidden or stacked beneath-surface particles cannot be counted.',
      'No chemical composition, mineral identity, moisture, mass, or purity by mass is inferred.',
      'Measurements remain in pixel units unless a valid co-planar calibration profile is supplied.'
    ],
    parameters: [
      { name: 'min_particle_area_px', type: 'integer', constraints: '10 .. 50000 px' },
      { name: 'max_particle_area_px', type: 'integer', constraints: '50 .. 500000 px' },
      { name: 'watershed_peak_ratio', type: 'number', constraints: '0.15 .. 0.90' },
      { name: 'min_sharpness_variance', type: 'number', constraints: '5 .. 500' },
      { name: 'max_foreground_fraction', type: 'number', constraints: '0.20 .. 0.95' },
      { name: 'foreign_min_color_delta_e', type: 'number', constraints: '5 .. 120' }
    ]
  },
  {
    id: 'manufacturing-surface-inspection',
    version: '0.1.0',
    availableVersions: ['0.1.0', '0.2.0'],
    displayName: 'Manufacturing Surface Inspection (VisA Benchmark)',
    domain: 'manufacturing',
    adapter: 'opencv_surface_anomaly',
    description:
      'Benchmark-stage surface anomaly localization for controlled manufacturing bench setups using Lab color and local texture deviation, separated capture-quality gates, and mandatory human review.',
    coverImage: '/assets/task-packs/baseline-inspection.png',
    liveReadiness: 'Live Supported',
    licence: 'MIT',
    thirdPartyNotices: [
      'OpenCV (Apache-2.0)',
      'NumPy (BSD-3-Clause)',
      'Amazon Visual Anomaly (VisA) benchmark dataset (CC BY 4.0)'
    ],
    calibrationRequirement: 'Optional planar scale calibration (defaults to pixel coordinates)',
    intendedUse: [
      'Flagging candidate surface anomalies and 8x8 spatial heatmaps on controlled matte bench inspections',
      'Separating capture-quality failures (blur, underexposure, glare) from product defect candidates'
    ],
    nonGoals: [
      'Autonomous factory pass/fail certification without physical factory sample validation',
      'Internal, hidden, X-ray, or chemical defect detection from a single RGB camera',
      'Particle counting or soil/biological grading'
    ],
    limitations: [
      'Benchmark-stage on Amazon VisA (CC BY 4.0 capsules & candle); NOT factory-qualified for production lines.',
      'Available versions: v0.1.0 (Lab/texture baseline rollback) and v0.2.0 (specular glare suppression + 16x16 normal patch coreset).',
      'High anomaly scores require human review; capture-quality failures trigger abstention separately.',
      'Measurements remain in pixel units unless a valid co-planar calibration profile is supplied.'
    ],
    parameters: [
      { name: 'anomaly_threshold', type: 'number', constraints: '1.0 .. 25.0' },
      { name: 'pixel_z_threshold', type: 'number', constraints: '1.0 .. 20.0' },
      { name: 'abstain_margin', type: 'number', constraints: '0.0 .. 0.5' },
      { name: 'min_region_area_px', type: 'integer', constraints: '4 .. 100000 px' },
      { name: 'min_sharpness_variance', type: 'number', constraints: '5 .. 500' },
      { name: 'max_glare_fraction', type: 'number', constraints: '0.01 .. 0.80' },
      {
        name: 'surface_category',
        type: 'string',
        constraints: 'general_bench_surface | capsules | candle'
      }
    ]
  },
  {
    id: 'microscopy-materials-morphology',
    version: '0.1.0',
    availableVersions: ['0.1.0', '0.2.0'],
    displayName: 'Microscopy & Materials Lab Morphology (Zenodo Benchmark Stage)',
    domain: 'materials',
    adapter: 'opencv_microscopy_morphology',
    description:
      'Local-first non-clinical SEM and optical brightfield/darkfield morphology analysis for lab specimens and mineral/granular materials. Computes watershed separation, D10/D50/D90 size distributions, circularity, and solidity with strict stage-micrometer gating.',
    coverImage: '/assets/task-packs/particle-inspection.png',
    liveReadiness: 'Live Supported',
    licence: 'MIT',
    thirdPartyNotices: [
      'OpenCV (Apache-2.0)',
      'SciPy (BSD-3-Clause)',
      'NumPy (BSD-3-Clause)',
      'Zenodo SEM Particle Micrographs 10.5281/zenodo.23498332 (CC BY 4.0)',
      'Zenodo Optical MAHLI Grains 10.5281/zenodo.12572878 (CC BY 4.0)'
    ],
    calibrationRequirement:
      'Optional verified stage micrometer for calibrated_um (defaults to pixel)',
    intendedUse: [
      'Classical morphological segmentation and 2D size/shape statistics on non-clinical SEM and optical micrographs',
      'Extracting equivalent diameter D10/D50/D90, circularity, solidity, and aspect ratio in pixel or verified micrometer units'
    ],
    nonGoals: [
      'Clinical pathology, blood smears, tissue diagnosis, or medical decision making',
      'Chemical or mineral composition identification from grayscale or RGB microscopy imagery',
      'Reporting calibrated_um dimensions without stage_micrometer_verified=true'
    ],
    limitations: [
      'Benchmark-stage on Zenodo SEM (10.5281/zenodo.23498332) and Optical MAHLI (10.5281/zenodo.12572878); NOT qualified for lab production metrology.',
      'Available versions: v0.2.0 (shading-resistant illumination flattening & hole filling) and v0.1.0 (rollback for ultra-dense touching spheres).',
      'Strictly non-clinical materials morphology only.',
      'Measurements stay in pixel coordinates unless stage_micrometer_verified=true or verified planar calibration is supplied.'
    ],
    parameters: [
      {
        name: 'background_polarity',
        type: 'string',
        constraints: 'auto | bright_on_dark | dark_on_bright'
      },
      { name: 'use_clahe', type: 'boolean', constraints: 'default true' },
      { name: 'split_touching', type: 'boolean', constraints: 'default true' },
      { name: 'min_feature_area_px', type: 'integer', constraints: '4 .. 50000 px' },
      { name: 'watershed_peak_ratio', type: 'number', constraints: '0.10 .. 0.95' },
      { name: 'stage_micrometer_um_per_px', type: 'number', constraints: '> 0 um/px' },
      {
        name: 'stage_micrometer_verified',
        type: 'boolean',
        constraints: 'must be true for calibrated_um'
      }
    ]
  },
  {
    id: 'baseline-inspection',
    version: '0.1.0',
    displayName: 'Baseline Classical Inspection',
    domain: 'general',
    adapter: 'opencv_baseline',
    description:
      'General-purpose classical OpenCV thresholding, morphology, connected components, and optional planar calibration projection.',
    coverImage: '/assets/task-packs/baseline-inspection.png',
    liveReadiness: 'Live Supported',
    licence: 'MIT',
    thirdPartyNotices: ['OpenCV (Apache-2.0)', 'NumPy (BSD-3-Clause)'],
    calibrationRequirement: 'Optional for pixel geometry (planar_mm requires co-planar target)',
    intendedUse: [
      'Foreground region segmentation and counting on controlled studio/bench captures',
      'Image quality diagnostics (resolution, luminance, blur variance)'
    ],
    nonGoals: [
      'Material or chemical composition identification',
      'Mass estimation or 3D thickness from uncalibrated 2D imagery'
    ],
    limitations: [
      '2D projected view only; touching or occluded objects may merge into single components.',
      'Physical mm units require an active co-planar calibration profile.'
    ],
    parameters: [
      { name: 'minimum_object_area_px', type: 'integer', constraints: '1 .. 100000 px' },
      { name: 'calibration', type: 'object', constraints: 'Optional verified profile reference' }
    ]
  },
  {
    id: 'calibration-check',
    version: '0.1.0',
    displayName: 'Intrinsic Camera Calibration Check',
    domain: 'calibration',
    adapter: 'opencv_calibration',
    description:
      'Multi-view checkerboard or ChArUco camera matrix, Brown-Conrady distortion, and RMS reprojection validation.',
    coverImage: '/assets/task-packs/calibration-check.png',
    liveReadiness: 'Batch Only',
    licence: 'MIT',
    thirdPartyNotices: ['OpenCV (Apache-2.0)'],
    calibrationRequirement: 'Produces intrinsic camera matrix & distortion coefficients',
    intendedUse: [
      'Multi-angle checkerboard or ChArUco lens distortion and camera intrinsics estimation'
    ],
    nonGoals: [
      'Single-image focal length guessing without a calibration board',
      '3D reconstruction'
    ],
    limitations: [
      'Requires planar scale or homography to convert intrinsics into physical mm dimensions.',
      'Requires 3 to 30 sharp calibration views per batch run.'
    ],
    parameters: [
      { name: 'target_type', type: 'string', constraints: 'checkerboard | charuco' },
      { name: 'cols / rows', type: 'integer', constraints: '3 .. 30 inner corners' },
      { name: 'square_size_mm', type: 'number', constraints: '0.1 .. 1000 mm' },
      { name: 'max_reprojection_error_px', type: 'number', constraints: '0.05 .. 10 px' }
    ]
  },
  {
    id: 'sample-color-stats',
    version: '0.1.0',
    displayName: 'Sample Color & Luminance Statistics',
    domain: 'diagnostics',
    adapter: 'sample_color_histogram',
    description:
      'Reference Task Pack verifying declarative parameter schemas, constrained Python adapter execution, and strict output schema validation.',
    coverImage: '/assets/task-packs/sample-color-stats.png',
    liveReadiness: 'Live Supported',
    licence: 'MIT',
    thirdPartyNotices: ['OpenCV (Apache-2.0)', 'NumPy (BSD-3-Clause)'],
    calibrationRequirement: 'Pixel luminance & channel diagnostics only',
    intendedUse: ['Channel intensity summary and luminance histogram inspection on still captures'],
    nonGoals: [
      'Colorimetric calibration without a verified reference color target',
      'Object classification or defect grading'
    ],
    limitations: [
      'Reports relative pixel intensity statistics under camera auto-exposure/white-balance only; no absolute radiometric calibration.'
    ],
    parameters: [{ name: 'bins', type: 'integer', constraints: '4 .. 64 histogram bins' }]
  }
];

export interface PublicIndustrySpec {
  slug: string;
  name: string;
  readinessLabel:
    | 'Flagship Pack'
    | 'Exploratory'
    | 'Research Only'
    | 'Non-Clinical Research Only'
    | 'Deferred';
  readinessTone: 'success' | 'info' | 'violet' | 'warning' | 'neutral';
  headline: string;
  summary: string;
  workflowSummary: string[];
  calibrationNotes: string;
  limitations: string[];
  recommendedPackIds: string[];
  warningBanner?: string;
}

export const PUBLIC_INDUSTRIES: PublicIndustrySpec[] = [
  {
    slug: 'manufacturing',
    name: 'Manufacturing & Granular QC',
    readinessLabel: 'Flagship Pack',
    readinessTone: 'success',
    headline: 'Controlled bench and tray visual inspection with reproducible audit trails.',
    summary:
      'Built around the Particle & Material Inspection and Baseline Classical Task Packs for surface particle counting, 2D watershed separation, and foreign-object screening on high-contrast trays.',
    workflowSummary: [
      'Capture stationary tray views via laptop webcam or LAN-paired mobile companion.',
      'Check sharpness variance and exposure before segmentation; abstain automatically on severely blurred frames.',
      'Project planar coordinates into millimeters with active checkerboard/scale calibration.',
      'Verify predictions in Human Review before locking measurements or publishing datasets.'
    ],
    calibrationNotes:
      'Co-planar scale or checkerboard homography with verified RMS reprojection error is mandatory before mm / mm² dimensions are displayed.',
    limitations: [
      'Measures only the visible top surface; does not estimate mass, density, or occluded layers.',
      'Automated defect classification requires domain-labeled datasets and explicit owner model approval.'
    ],
    recommendedPackIds: [
      'microscopy-materials-morphology',
      'manufacturing-surface-inspection',
      'particle-inspection',
      'baseline-inspection',
      'calibration-check'
    ]
  },
  {
    slug: 'agriculture',
    name: 'Agriculture & Seed Inspection',
    readinessLabel: 'Exploratory',
    readinessTone: 'info',
    headline: 'Bench-top grain, seed, and leaf morphology capture for research workflows.',
    summary:
      'Enables controlled visible grain counting and color/luminance profiling using existing classical baselines while teams collect annotated, authorization-governed local datasets.',
    workflowSummary: [
      'Spread dry grain or seed samples in a single non-overlapping layer on a matte tray.',
      'Verify original images with SHA-256 quarantine probing and run brightness/blur quality gates.',
      'Curate verified annotations and enforce acquisition-group splits to prevent session leakage.'
    ],
    calibrationNotes:
      'Use a flat reference ruler in the exact sample focal plane for seed length/width estimates; otherwise keep units in pixels.',
    limitations: [
      'Does not infer moisture content, protein grade, germination viability, or chemical composition.',
      'Outdoor canopy variability requires lighting control or custom trained Task Packs.'
    ],
    recommendedPackIds: ['particle-inspection', 'sample-color-stats']
  },
  {
    slug: 'research',
    name: 'Scientific & Laboratory Research',
    readinessLabel: 'Research Only',
    readinessTone: 'violet',
    headline: 'Evidence-first capture, deterministic datasets, and reproducible model lineage.',
    summary:
      'Designed for researchers who need immutable originals, exact versioned restoration profiles, split-leakage checks, and signed classical ML artifacts pinned to published dataset snapshots.',
    workflowSummary: [
      'Preserves immutable byte-identical original captures separately from any preview or enhancement.',
      'Freezes dataset snapshots by asset ID, annotation version payload hash, and acquisition group.',
      'Links every exported PDF/CSV/JSON report back to original SHA-256, Task Pack hash, and calibration signature.'
    ],
    calibrationNotes:
      'Microscopy or benchtop rigs should record magnification stage scale separately per lens objective via versioned calibration profiles.',
    limitations: [
      'Built-in classical packs are 2D surface baselines and not validated replacements for specialized metrology equipment without domain qualification.'
    ],
    recommendedPackIds: [
      'microscopy-materials-morphology',
      'baseline-inspection',
      'calibration-check',
      'sample-color-stats'
    ]
  },
  {
    slug: 'civil',
    name: 'Civil & Structural Inspection',
    readinessLabel: 'Deferred',
    readinessTone: 'neutral',
    headline: 'Structured evidence archival and reference-scale review prior to domain Task Packs.',
    summary:
      'Currently supported for local media custody, mobile field-to-workstation transfer over LAN, quality screening, and reference scale documentation. Domain-specific crack/structural packs are deferred to later milestones.',
    workflowSummary: [
      'Capture field evidence on mobile companion with offline-capable IndexedDB staging.',
      'Sync resumable transfers over local Wi-Fi when returning to workstation range.',
      'Store tamper-evident original SHA-256 hashes and operator review notes.'
    ],
    calibrationNotes:
      'Uncalibrated tilted wall photographs exhibit perspective foreshortening; planar reference markers placed directly on the surface plane are required.',
    limitations: [
      'No built-in structural safety rating, depth measurement, or subsurface crack inference exists in v0.1.'
    ],
    recommendedPackIds: ['baseline-inspection', 'calibration-check']
  },
  {
    slug: 'healthcare-research',
    name: 'Biomedical & Microscopy Research (Non-Clinical)',
    readinessLabel: 'Non-Clinical Research Only',
    readinessTone: 'warning',
    headline: 'Laboratory research governance only — strictly excluded from clinical care.',
    summary:
      'Supports laboratory sample organization, human verification, and permissioned training workflows within strict non-clinical governance boundaries.',
    warningBanner:
      'NON-CLINICAL RESEARCH ONLY: Camera Intelligence Platform is NOT a medical device and must NEVER be used for clinical diagnosis, patient triage, medical prognosis, or treatment decisions.',
    workflowSummary: [
      'Manage authorized research-only sample datasets with withdrawable consent provenance.',
      'Abstain cleanly on low-focus frames and log every human review correction.',
      'Enforce server-side RBAC, private local storage, and zero external cloud uploads.'
    ],
    calibrationNotes:
      'All optical stage calibrations remain strictly tied to fixed slide/tray focal geometry.',
    limitations: [
      'No clinical sensitivity/specificity claims, diagnostic labels, face identification, or protected personal health inferences are permitted.'
    ],
    recommendedPackIds: ['baseline-inspection', 'sample-color-stats']
  }
];

export interface PublicFeatureSpec {
  slug: string;
  title: string;
  eyebrow: string;
  subtitle: string;
  architectureHighlights: string[];
  operationalGuarantees: string[];
  relatedTo: '/docs/$slug' | '/task-packs' | '/security';
  relatedSlug?: string;
  relatedLabel: string;
}

export const PUBLIC_FEATURE_PAGES: PublicFeatureSpec[] = [
  {
    slug: 'live-analysis',
    title: 'Continuous Live Camera Analysis',
    eyebrow: 'PRIMARY WORKFLOW',
    subtitle:
      'Watch a smooth camera preview while bounded latest-frame inference produces traceable detections, tracks, and telemetry on your local hardware.',
    architectureHighlights: [
      'Decoupled preview and inference rates: Preview FPS vs Inference FPS vs End-to-End Latency are always reported separately.',
      'Latest-frame-wins bounded queue (maxQueue=1) prevents workstation memory buildup on 16 GB Apple Silicon hosts.',
      'Immediate ImageBitmap closure and requestVideoFrameCallback frame scheduling guard against memory leaks.'
    ],
    operationalGuarantees: [
      'Explicit permission request (no hidden background camera capture).',
      'Clean server-side coordination via PostgreSQL runtime_resource_slots between Live and Batch workloads.',
      'Continuous WebSocket live streaming, ByteTrack tracking, and paired mobile LAN streaming active under /live.'
    ],
    relatedTo: '/docs/$slug',
    relatedSlug: 'live-analysis',
    relatedLabel: 'Read Live Analysis architecture guide'
  },
  {
    slug: 'task-packs',
    title: 'Versioned Task Packs',
    eyebrow: 'DOMAIN MODULARITY',
    subtitle:
      'Plug domain-specific inspection logic into a shared local runtime using declarative JSON schemas, pinned adapters, and explicit capability manifests.',
    architectureHighlights: [
      'Every Task Pack declares strict parameters_schema, result_schema, resource budgets, and third-party notices.',
      'Six built-in MIT/Apache-2.0 baselines cover manufacturing surface anomaly screening (v0.1.0 & v0.2.0), microscopy & materials morphology (v0.1.0 & v0.2.0), granular particle counting, general segmentation, intrinsic calibration, and color diagnostics.',
      'Never executes arbitrary downloaded code without explicit sandbox and manifest validation.'
    ],
    operationalGuarantees: [
      'Exact task_pack_id, version, and manifest_sha256 preserved on every analysis result.',
      'Every Task Pack states both Intended Use and Non-Goals transparently.'
    ],
    relatedTo: '/task-packs',
    relatedLabel: 'Browse built-in Task Packs'
  },
  {
    slug: 'calibration',
    title: 'Camera Calibration & Physical Measurement',
    eyebrow: 'METROLOGY & UNITS',
    subtitle:
      'Distinguish uncalibrated pixel areas from verified millimeter measurements using multi-view checkerboard/ChArUco solves and planar scale bounds.',
    architectureHighlights: [
      'Computes camera intrinsics (camera_matrix, Brown-Conrady dist_coeffs) and RMS reprojection error via OpenCV.',
      'Enforces pixel-only (px) fallback whenever an active verified calibration profile is missing or expired.',
      'Displays measurement uncertainty estimates (± mm) rather than misleading infinite precision.'
    ],
    operationalGuarantees: [
      'Calibration profile ID and reprojection error stay attached to every result record.',
      'No focal-length guessing from single uncalibrated photographs.'
    ],
    relatedTo: '/docs/$slug',
    relatedSlug: 'calibration-and-units',
    relatedLabel: 'Read calibration & units guide'
  },
  {
    slug: 'evidence',
    title: 'Media Custody & Evidence Integrity',
    eyebrow: 'ORIGINALS PROTECTED',
    subtitle:
      'Quarantine verification, SHA-256 digests, separated filesystem media storage, and safe deletion blockers protect visual evidence across its full lifecycle.',
    architectureHighlights: [
      'Incoming files stay quarantined until Pillow/ffprobe structure checks pass and SHA-256 is verified.',
      'Original files are never overwritten by thumbnails, compressed previews, or enhanced derivatives.',
      'Safe deletion checks 6 blocker classes (active jobs, provenance records, published datasets, annotations, exports, legal holds).'
    ],
    operationalGuarantees: [
      'Training authorization is explicitly separated from media retention policy.',
      'Immutable audit tombstones remain traceable even if expired bytes are purged by owner command.'
    ],
    relatedTo: '/security',
    relatedLabel: 'Review security & retention model'
  },
  {
    slug: 'reports',
    title: 'Human Review, Provenance & Export',
    eyebrow: 'AUDIT LINEAGE',
    subtitle:
      'Separate raw model detections from human-approved findings, inspect complete input-to-model lineage, and export offline-ready JSON/CSV/PDF reports.',
    architectureHighlights: [
      'Every result links to exact original SHA-256, derivative/restoration profile hash, Task Pack manifest hash, and calibration ID.',
      'Side-by-side prediction vs human correction workflow with rationale notes and approval gates.',
      'Workspace-isolated exports verified against role permissions and audit logging.'
    ],
    operationalGuarantees: [
      'AI predictions are never silently promoted to approved measurements or ground truth labels.',
      'Synthetic validation cannot approve a production model.'
    ],
    relatedTo: '/docs/$slug',
    relatedSlug: 'security-and-backups',
    relatedLabel: 'Read governance & backup docs'
  }
];

export interface PublicDocArticle {
  slug: string;
  category: string;
  title: string;
  summary: string;
  updatedLabel: string;
  sections: Array<{
    heading: string;
    paragraphs: string[];
    command?: string;
  }>;
  callout: string;
}

export const PUBLIC_DOCS_ARTICLES: PublicDocArticle[] = [
  {
    slug: 'getting-started',
    category: 'Quickstart',
    title: 'Local Installation & First-Run Workspace Setup',
    summary:
      'Start PostgreSQL, the Fastify API daemon, Python Vision Worker, and React PWA locally on Apple Silicon or standard Linux/macOS machines.',
    updatedLabel: 'Verified P45 Baseline',
    sections: [
      {
        heading: '1. Verify Node, Python & Database Prerequisites',
        paragraphs: [
          'The platform runs 100% locally with Node.js 22, pnpm 10, Python 3.12+ (via uv), and PostgreSQL 16+. Zero paid cloud services or API keys are required.'
        ],
        command: 'just dev'
      },
      {
        heading: '2. Create First Workspace & Local Owner',
        paragraphs: [
          'When no accounts exist on the node, navigate to /create-workspace to bootstrap the first owner account cleanly via /api/v1/auth/bootstrap-first-owner. Once initialized, open registration disables automatically.'
        ],
        command: 'pnpm auth:reset-password'
      }
    ],
    callout:
      'Keep raw media storage outside source directories and schedule verified backups with scripts/ops/restore-verify.sh.'
  },
  {
    slug: 'live-analysis',
    category: 'Live Studio',
    title: 'Live Camera Frame Scheduling & Backpressure Architecture',
    summary:
      'Understand Preview FPS vs Inference FPS, latest-frame-wins frame dropping, and single heavy compute slot coordination.',
    updatedLabel: 'Verified Production Pipeline',
    sections: [
      {
        heading: 'Decoupled Frame Transport',
        paragraphs: [
          'The browser renders camera frames smoothly at full native refresh rate using <video> + requestVideoFrameCallback, while a bounded frame scheduler captures scaled WebP/JPEG bitmaps only when the local worker completes the prior frame (maxQueue=1).'
        ]
      },
      {
        heading: 'Truthful Latency & Stale Telemetry',
        paragraphs: [
          'Live overlays distinguish between smooth local preview and discrete inference timestamps. If inference stalls, a Stale indicator counts upward accurately instead of replaying stale results as fresh detections.'
        ]
      }
    ],
    callout:
      'Continuous live worker streaming, MIT ByteTrack tracking, and mobile LAN streaming operate live under /live.'
  },
  {
    slug: 'camera-and-pairing',
    category: 'Devices',
    title: 'Mobile Companion LAN Pairing & Resumable Transfers',
    summary:
      'Pair phones over local Wi-Fi using time-limited tokens and QR codes, and upload captures over resumable chunked HTTP.',
    updatedLabel: 'Verified P06 / P24',
    sections: [
      {
        heading: 'HTTPS / Localhost Camera Permissions',
        paragraphs: [
          'Modern mobile browsers require HTTPS (or desktop localhost) before granting navigator.mediaDevices.getUserMedia camera streams. Use local TLS termination on LAN when testing physical phones.'
        ]
      },
      {
        heading: 'Instant Device Revocation',
        paragraphs: [
          'Removing a paired device via Devices revokes its devtok_ token immediately on both HTTP uploads and active streaming sockets.'
        ]
      }
    ],
    callout:
      'File picker upload fallback remains available on mobile browsers when camera hardware access is denied.'
  },
  {
    slug: 'calibration-and-units',
    category: 'Metrology',
    title: 'Checkerboard, ChArUco & Planar Scale Calibration',
    summary:
      'Why pixel geometry (px) never upgrades silently to millimeters (mm), and how reprojection error bounds work.',
    updatedLabel: 'Verified P09 / P29',
    sections: [
      {
        heading: 'Intrinsic & Extrinsic Separation',
        paragraphs: [
          'Capture 3–30 multi-angle images of a checkerboard or ChArUco board using calibration-check@0.1.0 to solve lens intrinsics and Brown-Conrady radial/tangential distortion.'
        ]
      },
      {
        heading: 'Pixel-Only Fallback Enforcement',
        paragraphs: [
          'Without a verified active co-planar scale or homography, results remain labeled in pixels and exclude physical millimeter quantities.'
        ]
      }
    ],
    callout: 'Moving camera focal height invalidates planar mm accuracy until recalibrated.'
  },
  {
    slug: 'task-packs',
    category: 'Extensibility',
    title: 'Declarative Task Pack Manifests & Licencing Rules',
    summary:
      'Author safe OpenCV and permissive ONNX Task Packs with pinned parameter schemas, resource ceilings, and non-goal disclosures.',
    updatedLabel: 'Verified P08 / P35',
    sections: [
      {
        heading: 'Manifest Validation',
        paragraphs: [
          'Task Pack manifests (pack.json) validate against JSON Schema on API startup and compute an immutable manifest_sha256.'
        ],
        command: 'just check'
      },
      {
        heading: 'Zero-Budget & Permissive Model Policy',
        paragraphs: [
          'Only MIT, Apache-2.0, BSD-3-Clause, or compatibly licensed model weights are permitted. Copyleft AGPL dependencies are excluded.'
        ]
      }
    ],
    callout:
      'Every custom trained model must pass real non-synthetic qualification before deployment.'
  },
  {
    slug: 'security-and-backups',
    category: 'Operations',
    title: 'Security Scans, Quarantine Gates & Backup Verification',
    summary:
      'How quarantine probing, RBAC isolation, secret scanning, and database/media restore verification protect local data.',
    updatedLabel: 'Verified P14–P19 / P45',
    sections: [
      {
        heading: 'Running Full Quality & Security Gates',
        paragraphs: [
          'Before accepting any change, run the full repository formatting, build, typecheck, JS/Python tests, and offline security scanners.'
        ],
        command: 'pnpm format && just check && just security-full'
      },
      {
        heading: 'Database & Media Restore Check',
        paragraphs: [
          'Run the local verification script to confirm PostgreSQL dumps and original asset checksums match cleanly after backup.'
        ],
        command: 'bash scripts/ops/restore-verify.sh'
      }
    ],
    callout:
      'Never commit .env credentials, raw private captures, or unapproved third-party secrets into Git history.'
  }
];
