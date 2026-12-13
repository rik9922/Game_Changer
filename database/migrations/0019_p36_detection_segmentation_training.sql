-- Phase P36: Expand training_jobs architecture check for object detection and instance segmentation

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
    'transfer_mobilenet_onnx'
  )
);
