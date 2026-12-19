import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import type { AnnotationRecord, ResultProvenanceManifest } from '@camera-intel/api-contracts';
import { findRepoRoot } from '../../config/env.js';

export interface OverlayBoxItem {
  id: string;
  bbox: { x: number; y: number; width: number; height: number };
  centroid?: { x: number; y: number };
  label?: string;
  tone: 'region' | 'particle' | 'foreign' | 'annotation';
}

/** Extracts visual detection/particle/annotation bounding boxes from an inspection result payload. */
export function extractResultOverlayBoxes(
  resultPayload: Record<string, unknown>,
  annotations: AnnotationRecord[],
  includeAnnotations: boolean
): OverlayBoxItem[] {
  const boxes: OverlayBoxItem[] = [];
  const items = Array.isArray(resultPayload.items) ? resultPayload.items : [];

  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const itemRec = item as Record<string, unknown>;

    const regions = Array.isArray(itemRec.regions) ? itemRec.regions : [];
    regions.forEach((reg, idx) => {
      if (!reg || typeof reg !== 'object') return;
      const r = reg as Record<string, unknown>;
      const bbox = r.bbox_px as Record<string, unknown> | undefined;
      if (!bbox || typeof bbox.x !== 'number' || typeof bbox.y !== 'number') return;
      const centroid = r.centroid_px as Record<string, unknown> | undefined;
      boxes.push({
        id: `reg_${idx + 1}`,
        bbox: {
          x: Number(bbox.x),
          y: Number(bbox.y),
          width: Number(bbox.width ?? 10),
          height: Number(bbox.height ?? 10)
        },
        ...(centroid && typeof centroid.x === 'number' && typeof centroid.y === 'number'
          ? { centroid: { x: Number(centroid.x), y: Number(centroid.y) } }
          : {}),
        label:
          typeof r.area_px === 'number'
            ? `R${idx + 1} (${Math.round(r.area_px)}px)`
            : `R${idx + 1}`,
        tone: 'region'
      });
    });

    const instances = Array.isArray(itemRec.instances) ? itemRec.instances : [];
    for (const inst of instances) {
      if (!inst || typeof inst !== 'object') continue;
      const i = inst as Record<string, unknown>;
      const bbox = i.bbox_px as Record<string, unknown> | undefined;
      if (!bbox || typeof bbox.x !== 'number' || typeof bbox.y !== 'number') continue;
      const centroid = i.centroid_px as Record<string, unknown> | undefined;
      const classLabel = typeof i.class_label === 'string' ? i.class_label : 'granular_particle';
      const tone = classLabel === 'foreign_object' ? 'foreign' : 'particle';
      const instId = typeof i.instance_id === 'string' ? i.instance_id : `pt_${boxes.length + 1}`;
      boxes.push({
        id: instId,
        bbox: {
          x: Number(bbox.x),
          y: Number(bbox.y),
          width: Number(bbox.width ?? 10),
          height: Number(bbox.height ?? 10)
        },
        ...(centroid && typeof centroid.x === 'number' && typeof centroid.y === 'number'
          ? { centroid: { x: Number(centroid.x), y: Number(centroid.y) } }
          : {}),
        label: `${instId} (${classLabel})`,
        tone
      });
    }

    const defectCandidates = Array.isArray(itemRec.defect_candidates)
      ? itemRec.defect_candidates
      : [];
    for (const cand of defectCandidates) {
      if (!cand || typeof cand !== 'object') continue;
      const c = cand as Record<string, unknown>;
      const bbox = c.bbox_px as Record<string, unknown> | undefined;
      if (!bbox || typeof bbox.x !== 'number' || typeof bbox.y !== 'number') continue;
      const centroid = c.centroid_px as Record<string, unknown> | undefined;
      const candLabel = typeof c.label === 'string' ? c.label : 'surface_anomaly_candidate';
      const candId =
        typeof c.candidate_id === 'string' ? c.candidate_id : `sfc_${boxes.length + 1}`;
      const scoreSuffix = typeof c.peak_score === 'number' ? ` (${c.peak_score.toFixed(2)})` : '';
      boxes.push({
        id: candId,
        bbox: {
          x: Number(bbox.x),
          y: Number(bbox.y),
          width: Number(bbox.width ?? 10),
          height: Number(bbox.height ?? 10)
        },
        ...(centroid && typeof centroid.x === 'number' && typeof centroid.y === 'number'
          ? { centroid: { x: Number(centroid.x), y: Number(centroid.y) } }
          : {}),
        label: `${candId} (${candLabel}${scoreSuffix})`,
        tone: 'foreign'
      });
    }

    const morphFeatures = Array.isArray(itemRec.features) ? itemRec.features : [];
    for (const feat of morphFeatures) {
      if (!feat || typeof feat !== 'object') continue;
      const f = feat as Record<string, unknown>;
      const bbox = f.bbox_px as Record<string, unknown> | undefined;
      if (!bbox || typeof bbox.x !== 'number' || typeof bbox.y !== 'number') continue;
      const centroid = f.centroid_px as Record<string, unknown> | undefined;
      const featLabel = typeof f.label === 'string' ? f.label : 'morphology_feature';
      const featId = typeof f.feature_id === 'string' ? f.feature_id : `morph_${boxes.length + 1}`;
      const diamSuffix =
        typeof f.equivalent_diameter_um === 'number'
          ? ` (${f.equivalent_diameter_um.toFixed(1)}um)`
          : typeof f.equivalent_diameter_px === 'number'
            ? ` (${Math.round(f.equivalent_diameter_px)}px)`
            : '';
      boxes.push({
        id: featId,
        bbox: {
          x: Number(bbox.x),
          y: Number(bbox.y),
          width: Number(bbox.width ?? 10),
          height: Number(bbox.height ?? 10)
        },
        ...(centroid && typeof centroid.x === 'number' && typeof centroid.y === 'number'
          ? { centroid: { x: Number(centroid.x), y: Number(centroid.y) } }
          : {}),
        label: `${featId} (${featLabel}${diamSuffix})`,
        tone: 'particle'
      });
    }
  }

  if (includeAnnotations) {
    for (const ann of annotations) {
      const geom = ann.geometry as Record<string, unknown>;
      if (
        typeof geom.x === 'number' &&
        typeof geom.y === 'number' &&
        typeof geom.width === 'number' &&
        typeof geom.height === 'number'
      ) {
        boxes.push({
          id: ann.id,
          bbox: {
            x: Number(geom.x),
            y: Number(geom.y),
            width: Number(geom.width),
            height: Number(geom.height)
          },
          label: `${ann.kind}: ${ann.body.slice(0, 20)}`,
          tone: 'annotation'
        });
      }
    }
  }

  return boxes;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i]!;
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** Pure TypeScript RGBA PNG fallback when Python Pillow renderer is unavailable in minimal unit runs. */
export function renderFallbackOverlayPng(
  width: number,
  height: number,
  overlays: OverlayBoxItem[]
): Buffer {
  const srcW = Math.max(1, width);
  const srcH = Math.max(1, height);
  const w = Math.max(64, Math.min(1200, srcW));
  const h = Math.max(64, Math.min(900, srcH));
  const sx = w / srcW;
  const sy = h / srcH;
  const raw = Buffer.alloc((w * 4 + 1) * h);

  for (let y = 0; y < h; y += 1) {
    const rowStart = y * (w * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < w; x += 1) {
      const p = rowStart + 1 + x * 4;
      raw[p] = 241;
      raw[p + 1] = 245;
      raw[p + 2] = 249;
      raw[p + 3] = 255;
    }
  }

  for (const box of overlays.slice(0, 100)) {
    const x0 = Math.max(0, Math.min(w - 2, Math.round(box.bbox.x * sx)));
    const y0 = Math.max(0, Math.min(h - 2, Math.round(box.bbox.y * sy)));
    const x1 = Math.max(x0 + 1, Math.min(w - 1, x0 + Math.max(2, Math.round(box.bbox.width * sx))));
    const y1 = Math.max(
      y0 + 1,
      Math.min(h - 1, y0 + Math.max(2, Math.round(box.bbox.height * sy)))
    );
    const [r, g, b] =
      box.tone === 'foreign'
        ? [220, 38, 38]
        : box.tone === 'particle'
          ? [2, 132, 199]
          : [16, 185, 129];

    for (let x = x0; x <= x1; x += 1) {
      for (const yy of [y0, y1]) {
        const p = yy * (w * 4 + 1) + 1 + x * 4;
        raw[p] = r;
        raw[p + 1] = g;
        raw[p + 2] = b;
        raw[p + 3] = 255;
      }
    }
    for (let y = y0; y <= y1; y += 1) {
      for (const xx of [x0, x1]) {
        const p = y * (w * 4 + 1) + 1 + xx * 4;
        raw[p] = r;
        raw[p + 1] = g;
        raw[p + 2] = b;
        raw[p + 3] = 255;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

async function resolvePythonBinary(repoRoot: string): Promise<string | null> {
  const venvPython = path.join(repoRoot, '.venv', 'bin', 'python');
  try {
    await fs.access(venvPython);
    return venvPython;
  } catch {
    return null;
  }
}

/** Renders an annotated overlay PNG against the source capture image (with pure-TS fallback). */
export async function renderInspectionOverlayPng(input: {
  manifest: ResultProvenanceManifest;
  resultPayload: Record<string, unknown>;
  annotations: AnnotationRecord[];
  includeAnnotations: boolean;
  primaryImagePath: string | null;
}): Promise<Buffer> {
  const overlays = extractResultOverlayBoxes(
    input.resultPayload,
    input.annotations,
    input.includeAnnotations
  );

  const repoRoot = findRepoRoot();
  const pythonBin = await resolvePythonBinary(repoRoot);
  const scriptPath = path.join(repoRoot, 'services', 'vision_worker', 'render_overlay.py');

  if (pythonBin) {
    try {
      await fs.access(scriptPath);
      const banner = `${input.manifest.job.task_pack_id}@${input.manifest.job.task_pack_version} | sha:${input.manifest.provenance_sha256.slice(0, 12)}`;
      const payloadJson = JSON.stringify({
        image_path: input.primaryImagePath,
        overlays,
        banner
      });
      const child = await new Promise<Buffer>((resolve, reject) => {
        const proc = execFile(
          pythonBin,
          [scriptPath],
          { encoding: 'buffer', maxBuffer: 25 * 1024 * 1024, timeout: 15000 },
          (err, stdout) => {
            if (err) {
              reject(err);
              return;
            }
            resolve(stdout);
          }
        );
        proc.stdin?.end(payloadJson, 'utf8');
      });
      if (child.length > 8 && child[0] === 0x89 && child[1] === 0x50) {
        return child;
      }
    } catch {
      // Fallback cleanly to deterministic TS RGBA renderer below
    }
  }

  const width = input.manifest.source_media[0]?.width ?? 640;
  const height = input.manifest.source_media[0]?.height ?? 480;
  return renderFallbackOverlayPng(width, height, overlays);
}
