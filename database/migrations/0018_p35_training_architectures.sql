-- P35 / M35: Separate classical engineered-feature architectures from image-tensor CNN & pretrained transfer backbones while keeping legacy P28 rows compatible

DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'training_jobs'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%architecture%'
  LOOP
    EXECUTE format('ALTER TABLE training_jobs DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE training_jobs
  ADD CONSTRAINT training_jobs_architecture_check CHECK (
    architecture IN (
      'classical_logreg_features',
      'classical_mlp_features',
      'classical_logreg_onnx',
      'classical_multiscale_mlp_onnx',
      'compact_conv_image_onnx',
      'pretrained_mobilenet_v3_small_onnx',
      'transfer_mobilenet_onnx'
    )
  );
