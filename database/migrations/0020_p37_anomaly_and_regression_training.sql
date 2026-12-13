-- Phase P37: Expand dataset problem_type, annotation_type, and training_jobs architecture constraints
-- for normal-only anomaly detection and continuous visual regression models

ALTER TABLE asset_annotations DROP CONSTRAINT IF EXISTS asset_annotations_annotation_type_check;
ALTER TABLE asset_annotations ADD CONSTRAINT asset_annotations_annotation_type_check CHECK (
  annotation_type IN (
    'classification',
    'bbox',
    'polygon',
    'instance_mask',
    'semantic_mask',
    'landmark',
    'quality_label',
    'anomaly_label',
    'regression_target'
  )
);

ALTER TABLE training_datasets DROP CONSTRAINT IF EXISTS training_datasets_problem_type_check;
ALTER TABLE training_datasets ADD CONSTRAINT training_datasets_problem_type_check CHECK (
  problem_type IN (
    'classification',
    'detection',
    'segmentation',
    'quality',
    'regression',
    'anomaly'
  )
);

ALTER TABLE training_jobs DROP CONSTRAINT IF EXISTS training_jobs_architecture_check;
ALTER TABLE training_jobs ADD CONSTRAINT training_jobs_architecture_check CHECK (
  architecture IN (
    'classical_logreg_features',
    'classical_mlp_features',
    'classical_logreg_onnx',
    'classical_multiscale_mlp_onnx',
    'compact_conv_image_onnx',
    'pretrained_mobilenet_v3_small_onnx',
    'compact_grid_detector_onnx',
    'compact_unet_instance_seg_onnx',
    'normal_patch_memory_anomaly_onnx',
    'compact_visual_regressor_onnx',
    'transfer_mobilenet_onnx'
  )
);
