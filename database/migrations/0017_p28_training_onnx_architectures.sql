-- P28 / M28: Add ONNX-exportable training architectures while keeping classical architectures compatible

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
      'transfer_mobilenet_onnx'
    )
  );
