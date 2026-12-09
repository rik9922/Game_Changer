import type { ResultProvenanceManifest } from '@camera-intel/api-contracts';
import { describe, expect, it } from 'vitest';
import {
  escapeCsvCell,
  escapeHtml,
  redactSensitiveMetadata,
  renderExportDocument,
  renderExportDocumentAsync
} from '../src/modules/reviews/provenance.service.js';

function makeSampleManifest(redacted: boolean): ResultProvenanceManifest {
  return {
    provenance_version: 'p12.provenance.v1',
    provenance_sha256: 'a'.repeat(64),
    generated_at: '2026-12-08T12:00:00.000Z',
    redacted,
    result: {
      id: 'res_test_1',
      job_id: 'job_test_1',
      workspace_id: 'ws_1',
      project_id: 'prj_1',
      schema_version: '1.0',
      status: 'complete',
      created_at: '2026-12-08T11:55:00.000Z'
    },
    job: {
      id: 'job_test_1',
      task_pack_id: 'particle-inspection',
      task_pack_version: '0.1.0',
      task_pack_version_id: 'tpv_1',
      manifest_sha256: 'b'.repeat(64),
      worker_id: 'worker-m5-1',
      parameters: { min_particle_area_px: 25 },
      execution: { algorithm_version: 'opencv-particle-watershed-0.1' },
      created_at: '2026-12-08T11:54:00.000Z',
      started_at: '2026-12-08T11:54:01.000Z',
      finished_at: '2026-12-08T11:54:03.000Z'
    },
    task_pack: {
      task_pack_id: 'particle-inspection',
      version: '0.1.0',
      manifest_sha256: 'b'.repeat(64),
      licence: { license_id: 'BSD-3-Clause' }
    },
    source_media: [
      {
        media_asset_id: 'ast_1',
        role: 'primary',
        original_filename: 'tray<script>alert(1)</script>.png',
        mime_type: 'image/png',
        byte_size: 4096,
        recorded_sha256: 'c'.repeat(64),
        live_sha256: 'c'.repeat(64),
        integrity_status: 'verified',
        captured_at: '2026-12-08T11:50:00.000Z',
        width: 1280,
        height: 720,
        device_id: 'cam-1',
        capture_context: { facing_mode: 'environment' }
      }
    ],
    all_source_media_verified: true,
    calibrations: [],
    measurement_summary: {
      count: 1,
      validated_count: 1,
      uncalibrated_count: 0,
      invalid_count: 0
    },
    human_layer: {
      annotations_count: 1,
      open_annotations_count: 1,
      corrections_count: 1,
      net_count_delta: 2,
      net_foreign_count_delta: 0,
      latest_review: null,
      review_history_count: 0,
      original_result_immutable: true
    }
  };
}

describe('P12 provenance redaction and export renderer unit tests', () => {
  it('strips GPS, serial, IP, and PII keys recursively when redact=true', () => {
    const raw = {
      facing_mode: 'environment',
      gps_latitude: 37.7749,
      gps_longitude: -122.4194,
      device_serial: 'SN-123456',
      operator_email: 'op@example.com',
      nested: {
        lat: 37.77,
        lon: -122.41,
        lighting: 'daylight',
        location_name: 'Plant B'
      },
      safe_list: [{ ip_address: '10.0.0.5', preset: 'standard' }]
    };

    const redacted = redactSensitiveMetadata(raw, true);
    expect(redacted.facing_mode).toBe('environment');
    expect(redacted.gps_latitude).toBeUndefined();
    expect(redacted.gps_longitude).toBeUndefined();
    expect(redacted.device_serial).toBeUndefined();
    expect(redacted.operator_email).toBeUndefined();
    expect(redacted.nested).toEqual({ lighting: 'daylight' });
    expect(redacted.safe_list).toEqual([{ preset: 'standard' }]);

    const unredacted = redactSensitiveMetadata(raw, false);
    expect(unredacted.gps_latitude).toBe(37.7749);
  });

  it('escapes HTML entities cleanly and renders valid JSON, CSV, and self-contained HTML exports', async () => {
    expect(escapeHtml('<script>"test"&\'x\'</script>')).toBe(
      '&lt;script&gt;&quot;test&quot;&amp;&#39;x&#39;&lt;/script&gt;'
    );
    expect(escapeCsvCell('hello, "world"\nline2')).toBe('"hello, ""world""\nline2"');
    expect(escapeCsvCell('=CMD("calc")')).toBe('"\'=CMD(""calc"")"');
    expect(escapeCsvCell('-2')).toBe('-2');

    const manifest = makeSampleManifest(true);
    const common = {
      manifest,
      resultPayload: {
        visible_particle_count: 18,
        foreign_object_count: 1,
        summary: 'Tray scan <verified>'
      },
      resultQuality: { score: 0.96 },
      resultLimitations: ['Visible surface particles only'],
      annotations: [
        {
          id: 'ann_1',
          result_id: 'res_test_1',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          media_asset_id: 'ast_1',
          author_user_id: 'usr_1',
          kind: 'comment',
          body: 'Note with <b>tag</b> & comma, quote"',
          geometry: {},
          status: 'open',
          resolved_by_user_id: null,
          resolved_at: null,
          revision: 1,
          created_at: '2026-12-08T12:00:00.000Z',
          updated_at: '2026-12-08T12:00:00.000Z'
        }
      ],
      corrections: [
        {
          id: 'corr_1',
          result_id: 'res_test_1',
          workspace_id: 'ws_1',
          project_id: 'prj_1',
          author_user_id: 'usr_1',
          correction_type: 'adjust_count_note',
          target_instance_id: null,
          original_label: null,
          corrected_label: null,
          count_delta: 2,
          foreign_count_delta: 0,
          geometry: {},
          rationale: 'Two partially occluded grains at edge',
          created_at: '2026-12-08T12:00:00.000Z'
        }
      ],
      reviews: [],
      measurements: [
        {
          id: 'meas_1',
          measurement_kind: 'diameter',
          label: 'median_diameter',
          value: 1.42,
          unit: 'mm',
          coordinate_space: 'calibrated_planar',
          method: 'planar_homography',
          validity_status: 'validated',
          calibration_profile_id: 'cal_1',
          created_at: '2026-12-08T11:55:00.000Z'
        }
      ],
      includeAnnotations: true,
      includeCorrections: true,
      includeReviews: true
    };

    const jsonOut = renderExportDocument({ format: 'json', ...common });
    expect(jsonOut.mimeType).toContain('application/json');
    const parsedJson = JSON.parse(jsonOut.buffer.toString('utf8')) as {
      export_schema: string;
      original_ai_result: { payload: { visible_particle_count: number } };
      provenance_manifest: ResultProvenanceManifest;
    };
    expect(parsedJson.export_schema).toBe('p12.export.v1');
    expect(parsedJson.original_ai_result.payload.visible_particle_count).toBe(18);
    expect(parsedJson.provenance_manifest.provenance_sha256).toBe('a'.repeat(64));

    const csvOut = renderExportDocument({ format: 'csv', ...common });
    expect(csvOut.mimeType).toContain('text/csv');
    const csvText = csvOut.buffer.toString('utf8');
    expect(csvText).toContain('provenance,res_test_1,verified,particle-inspection@0.1.0');
    expect(csvText).toContain('measurement,meas_1,validated,median_diameter,1.42,mm');

    const htmlOut = renderExportDocument({ format: 'html', ...common });
    expect(htmlOut.mimeType).toContain('text/html');
    const htmlText = htmlOut.buffer.toString('utf8');
    expect(htmlText).toContain('<!doctype html>');
    expect(htmlText).not.toContain('<script>alert(1)</script>');
    expect(htmlText).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(htmlText).toContain('&lt;b&gt;tag&lt;/b&gt;');

    const pdfOut = renderExportDocument({ format: 'pdf', ...common });
    expect(pdfOut.mimeType).toBe('application/pdf');
    const pdfText = pdfOut.buffer.toString('latin1');
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('%%EOF');
    expect(pdfText).toContain('res_test_1');
    expect(pdfText).toContain('aaaaaaaaaaaa');

    const overlayOut = await renderExportDocumentAsync({
      format: 'overlay_png',
      ...common,
      resultPayload: {
        ...common.resultPayload,
        items: [
          {
            regions: [
              {
                bbox_px: { x: 20, y: 30, width: 120, height: 80 },
                centroid_px: { x: 80, y: 70 },
                area_px: 9600
              }
            ]
          }
        ]
      }
    });
    expect(overlayOut.mimeType).toBe('image/png');
    expect(overlayOut.buffer.subarray(0, 8)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    );
  });
});
