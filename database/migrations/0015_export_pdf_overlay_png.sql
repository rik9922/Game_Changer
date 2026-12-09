-- Phase 23: Expand export_artifacts_format_check to allow 'pdf' and 'overlay_png' alongside existing formats
ALTER TABLE export_artifacts
  DROP CONSTRAINT IF EXISTS export_artifacts_format_check;

ALTER TABLE export_artifacts
  ADD CONSTRAINT export_artifacts_format_check
  CHECK (format = ANY (ARRAY['json'::text, 'csv'::text, 'html'::text, 'pdf'::text, 'overlay_png'::text]));
