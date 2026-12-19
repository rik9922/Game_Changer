import type {
  AnnotationRecord,
  ResultCorrection,
  ResultProvenanceManifest,
  ReviewRecord
} from '@camera-intel/api-contracts';
import type { FullResultBundle } from './provenance.service.js';

function sanitizeAscii(text: string): string {
  return text
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/\u00b7/g, '|')
    .replace(/\u00b1/g, '+/-')
    .replace(/[^\x20-\x7e]/g, '?');
}

function escapePdfString(text: string): string {
  return sanitizeAscii(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function wrapLine(text: string, maxChars: number): string[] {
  const clean = sanitizeAscii(text);
  if (clean.length <= maxChars) return [clean];
  const lines: string[] = [];
  let remaining = clean;
  while (remaining.length > maxChars) {
    let splitIdx = remaining.lastIndexOf(' ', maxChars);
    if (splitIdx < Math.floor(maxChars * 0.4)) {
      splitIdx = maxChars;
    }
    lines.push(remaining.slice(0, splitIdx).trimEnd());
    remaining = remaining.slice(splitIdx).trimStart();
  }
  if (remaining.length > 0) {
    lines.push(remaining);
  }
  return lines;
}

interface PdfLine {
  text: string;
  bold?: boolean;
  size?: number;
}

/** Renders a valid multi-page PDF 1.4 inspection provenance report with zero external dependencies. */
export function renderInspectionPdf(input: {
  manifest: ResultProvenanceManifest;
  resultPayload: Record<string, unknown>;
  resultQuality: Record<string, unknown>;
  resultLimitations: string[];
  annotations: AnnotationRecord[];
  corrections: ResultCorrection[];
  reviews: ReviewRecord[];
  measurements: FullResultBundle['measurementsList'];
  includeAnnotations: boolean;
  includeCorrections: boolean;
  includeReviews: boolean;
}): Buffer {
  const rawLines: PdfLine[] = [];
  const pushHeading = (title: string) => {
    rawLines.push({ text: '' });
    rawLines.push({ text: title, bold: true, size: 12 });
  };
  const pushRow = (text: string, size = 9) => {
    for (const part of wrapLine(text, 92)) {
      rawLines.push({ text: part, bold: false, size });
    }
  };

  rawLines.push({
    text: 'Camera Intelligence - Verifiable Visual Inspection Report',
    bold: true,
    size: 14
  });
  pushRow(
    `Generated: ${input.manifest.generated_at} | Redacted: ${String(input.manifest.redacted)}`
  );
  pushRow(
    `Result ID: ${input.manifest.result.id} | Job ID: ${input.manifest.job.id} | Date: ${input.manifest.result.created_at}`
  );
  if (input.manifest.sample_identification) {
    const si = input.manifest.sample_identification;
    pushRow(
      `Sample: ${si.sample_id ?? si.specimen_id ?? 'n/a'} | Batch: ${si.batch_id ?? 'n/a'} | Material: ${si.material_name ?? 'n/a'} | Project: ${si.project_name ?? input.manifest.result.project_id}`
    );
  }
  pushRow(
    `Task Pack: ${input.manifest.job.task_pack_id}@${input.manifest.job.task_pack_version} (sha256: ${input.manifest.job.manifest_sha256 ?? 'n/a'})`
  );
  pushRow(`Provenance SHA-256: ${input.manifest.provenance_sha256}`);
  pushRow(
    `Official Status: ${input.manifest.human_layer.latest_review?.decision ?? 'pending_review'} | All Source Media Verified: ${String(input.manifest.all_source_media_verified)}`
  );
  if (input.manifest.task_pack?.licence) {
    pushRow(`Licence: ${JSON.stringify(input.manifest.task_pack.licence)}`);
  }

  if (input.manifest.model_deployment || input.manifest.algorithm_or_model) {
    const md = input.manifest.model_deployment;
    const am = input.manifest.algorithm_or_model;
    pushHeading('Model, Algorithm & Dataset Lineage');
    if (md) {
      pushRow(
        `Model: ${md.model_name ?? md.model_artifact_id}@${md.model_version ?? 'n/a'} (${md.model_artifact_kind ?? 'unknown'}) | Qualification: ${md.qualification_verdict ?? 'n/a'}`
      );
      pushRow(
        `Model SHA-256: ${md.model_sha256 ?? 'n/a'} | Signature: ${md.model_signature_status ?? 'n/a'}`
      );
      if (md.dataset_version_id || md.dataset_name) {
        pushRow(
          `Dataset Lineage: ${md.dataset_name ?? md.dataset_version_id} v${md.dataset_version ?? '?'} | Snapshot SHA-256: ${md.dataset_snapshot_sha256 ?? 'n/a'}`
        );
      }
    } else if (am) {
      pushRow(
        `Algorithm: ${am.name}@${am.version} (${am.kind}) | Ref SHA-256: ${am.sha256 ?? 'n/a'}`
      );
    }
  }

  pushHeading('Original AI Output, Quality & Abstentions (Immutable)');
  pushRow(`Status: ${input.manifest.result.status}`);
  pushRow(`Quality: ${JSON.stringify(input.resultQuality)}`);
  const absReasons = Array.isArray(input.resultPayload.abstention_reasons)
    ? input.resultPayload.abstention_reasons.map((r) => String(r)).join(' ; ')
    : '';
  pushRow(
    `Abstained: ${String(Boolean(input.resultPayload.abstained))}${absReasons ? ` | Reasons: ${absReasons}` : ''}`
  );
  const summaryPayload = { ...input.resultPayload };
  if (Array.isArray(summaryPayload.items)) {
    summaryPayload.items_count = summaryPayload.items.length;
    summaryPayload.items = `[${summaryPayload.items.length} item(s)]`;
  }
  if (Array.isArray(summaryPayload.detections)) {
    summaryPayload.detections_count = summaryPayload.detections.length;
    summaryPayload.detections = `[${summaryPayload.detections.length} detection(s)]`;
  }
  if (Array.isArray(summaryPayload.instance_masks)) {
    summaryPayload.instance_masks_count = summaryPayload.instance_masks.length;
    summaryPayload.instance_masks = `[${summaryPayload.instance_masks.length} mask(s)]`;
  }
  if (Array.isArray(summaryPayload.features)) {
    summaryPayload.features_count = summaryPayload.features.length;
    summaryPayload.features = `[${summaryPayload.features.length} feature(s)]`;
  }
  if (Array.isArray(summaryPayload.defect_candidates)) {
    summaryPayload.defect_candidates_count = summaryPayload.defect_candidates.length;
    summaryPayload.defect_candidates = `[${summaryPayload.defect_candidates.length} candidate(s)]`;
  }
  const modeParts: string[] = [];
  if (typeof input.resultPayload.scoring_mode === 'string') {
    modeParts.push(`scoring_mode=${input.resultPayload.scoring_mode}`);
  }
  if (typeof input.resultPayload.glare_suppressed_fraction === 'number') {
    modeParts.push(
      `glare_suppressed=${(input.resultPayload.glare_suppressed_fraction * 100).toFixed(1)}%`
    );
  }
  if (typeof input.resultPayload.segmentation_mode === 'string') {
    modeParts.push(`segmentation_mode=${input.resultPayload.segmentation_mode}`);
  }
  if (typeof input.resultPayload.polarity_used === 'string') {
    modeParts.push(`polarity_used=${input.resultPayload.polarity_used}`);
  }
  if (typeof input.resultPayload.calibration_verified === 'boolean') {
    modeParts.push(`calibration_verified=${String(input.resultPayload.calibration_verified)}`);
  }
  if (modeParts.length > 0) {
    pushRow(`Mode & Verification: ${modeParts.join(' | ')}`);
  }
  pushRow(`Payload Summary: ${JSON.stringify(summaryPayload)}`);
  pushRow(
    `Limitations: ${input.resultLimitations.length > 0 ? input.resultLimitations.join(' ; ') : 'none recorded'}`
  );

  pushHeading(`Source Media Integrity (${input.manifest.source_media.length})`);
  if (input.manifest.source_media.length === 0) {
    pushRow('No source media attached');
  } else {
    for (const src of input.manifest.source_media) {
      pushRow(
        `- ${src.original_filename} [${src.integrity_status}] | device=${src.device_id ?? 'unknown'} | captured=${src.captured_at ?? 'n/a'}`
      );
      pushRow(
        `  recorded_sha256=${src.recorded_sha256} | live_sha256=${src.live_sha256 ?? 'missing'}`
      );
    }
  }

  pushHeading(
    `Calibrations (${input.manifest.calibrations.length}) & Measurements (${input.measurements.length})`
  );
  for (const cal of input.manifest.calibrations) {
    pushRow(
      `- Calibration: ${cal.name} v${cal.version} (${cal.method}, ${cal.status}, id=${cal.id})`
    );
  }
  if (input.measurements.length === 0) {
    pushRow('No geometric measurements recorded for this result.');
  } else {
    for (const m of input.measurements) {
      pushRow(
        `- ${m.label ?? m.measurement_kind}: ${m.value} ${m.unit} (${m.coordinate_space}, ${m.validity_status}, method=${m.method})`
      );
    }
  }

  if (input.includeReviews) {
    pushHeading(`Official Reviews (${input.reviews.length})`);
    if (input.reviews.length === 0) {
      pushRow('No official reviews recorded.');
    } else {
      for (const r of input.reviews) {
        pushRow(`- Rev #${r.revision} [${r.decision}] by ${r.reviewer_user_id}: ${r.rationale}`);
      }
    }
  }

  if (input.includeCorrections) {
    pushHeading(
      `Human Corrections (${input.corrections.length}, net_delta=${input.manifest.human_layer.net_count_delta})`
    );
    if (input.corrections.length === 0) {
      pushRow('No human corrections recorded.');
    } else {
      for (const c of input.corrections) {
        pushRow(
          `- ${c.correction_type}: particle_delta=${c.count_delta}, foreign_delta=${c.foreign_count_delta} | ${c.rationale}`
        );
      }
    }
  }

  if (input.includeAnnotations) {
    pushHeading(`Annotations (${input.annotations.length})`);
    if (input.annotations.length === 0) {
      pushRow('No annotations recorded.');
    } else {
      for (const a of input.annotations) {
        pushRow(`- ${a.kind} (${a.status}, r${a.revision}): ${a.body}`);
      }
    }
  }

  // Paginate lines across US Letter pages (612 x 792 pt)
  const pageHeight = 792;
  const pageWidth = 612;
  const topY = 744;
  const bottomY = 48;
  const pages: string[][] = [[]];
  let currentY = topY;

  for (const line of rawLines) {
    const size = line.size ?? 9;
    const stepY = line.text === '' ? 8 : size + 4;
    if (currentY - stepY < bottomY) {
      pages.push([]);
      currentY = topY;
    }
    if (line.text !== '') {
      const font = line.bold ? 'F2' : 'F1';
      pages[pages.length - 1]!.push(
        `BT /${font} ${size} Tf 48 ${currentY} Td (${escapePdfString(line.text)}) Tj ET`
      );
    }
    currentY -= stepY;
  }

  // Build PDF object stream deterministically
  // Objects: 1=Catalog, 2=Pages, 3=Helvetica, 4=Helvetica-Bold, 5..=Page/Content pairs
  const objects: Array<{ id: number; body: string }> = [];
  const pageIds: number[] = [];
  let nextObjId = 5;

  for (const pageOps of pages) {
    const pageObjId = nextObjId++;
    const contentObjId = nextObjId++;
    pageIds.push(pageObjId);
    const stream = pageOps.join('\n');
    objects.push({
      id: pageObjId,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>`
    });
    objects.push({
      id: contentObjId,
      body: `<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream`
    });
  }

  const allObjects: Array<{ id: number; body: string }> = [
    { id: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    {
      id: 2,
      body: `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
    },
    { id: 3, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' },
    { id: 4, body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>' },
    ...objects
  ];

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xff\xff\xff\xff\n', 'binary')];
  const offsets: number[] = [0];
  let cursor = chunks[0]!.length;

  for (const obj of allObjects) {
    offsets[obj.id] = cursor;
    const serialized = Buffer.from(`${obj.id} 0 obj\n${obj.body}\nendobj\n`, 'utf8');
    chunks.push(serialized);
    cursor += serialized.length;
  }

  const xrefOffset = cursor;
  const totalObjects = allObjects.length + 1;
  const xrefLines = ['xref', `0 ${totalObjects}`, '0000000000 65535 f '];
  for (let i = 1; i < totalObjects; i += 1) {
    const off = offsets[i] ?? 0;
    xrefLines.push(`${String(off).padStart(10, '0')} 00000 n `);
  }
  xrefLines.push(
    'trailer',
    `<< /Size ${totalObjects} /Root 1 0 R >>`,
    'startxref',
    String(xrefOffset),
    '%%EOF'
  );
  chunks.push(Buffer.from(`${xrefLines.join('\n')}\n`, 'utf8'));

  return Buffer.concat(chunks);
}
