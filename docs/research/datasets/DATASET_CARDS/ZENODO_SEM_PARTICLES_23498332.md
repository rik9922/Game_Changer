# Dataset Card — Zenodo SEM Particle Size & Shape (`10.5281/zenodo.23498332`)

- **Dataset ID:** `zenodo_sem_particles_23498332`
- **Title:** Protocol for automated particle size and shape analysis from SEM images using the Segment Anything Model
- **Creator:** Habtom Desta Asfaw
- **DOI:** `10.5281/zenodo.23498332`
- **Official URL:** `https://zenodo.org/records/23498332`
- **Downloaded Archive:** `Data_S2_data.zip` (`https://zenodo.org/api/records/23498332/files/Data_S2_data.zip/content`)
- **Verified Licence:** `CC BY 4.0` (`https://creativecommons.org/licenses/by/4.0/`)
- **P58 Approval Status:** **`APPROVED_WITH_CONDITIONS`**
- **P58 Acquisition Status:** **`ACQUIRED_AND_VERIFIED`**

## Observed Archive & Extracted Inventory (`2026-12-17`)

- **Archive size:** `61,354,520` bytes (`58.51 MiB`)
- **Official Zenodo MD5 (`MATCHED`):** `f3beb50d67f3567010d5b4050e5d1adb`
- **Archive SHA-256:** `514ccc0c8b42f7c4a7ec65ce447780f6e7e58b8a816692d7eb33581cb2d8a80c`
- **Manifest file:** [`zenodo_sem_particles_23498332.sha256.json`](../../../../data/manifests/datasets/zenodo_sem_particles_23498332.sha256.json)
- **Extracted files:** `187` files (`67,625,863` bytes uncompressed, `0` quarantined)
  - `.csv`: `98` (`notebook_output/*` & `quality_control_tables/*` containing `Area_pixels`, `Area_sq_microns`, `Equivalent_Diameter_microns`, `Perimeter_micrometers`, `Centroid_X`, `Centroid_Y`, `BBox_*`, `Aspect_Ratio`, `Circularity`)
  - `.jpg`: `30` (SEM micrograph frames)
  - `.tif`: `2` (Zeiss SEM micrographs; valid OpenCV & Pillow decode)
  - `.npz`: `28` (segmentation mask archives)
  - `.json`: `27` (metadata / QC sidecars)
  - `.zip`: `2` (`HC1-Analysis-on-GPU.zip`, `HC2-Analysis-on-GPU.zip`)
- **Image validation:** `32 / 32` images passed magic-byte (`jpeg`/`tiff`), `PIL.Image.verify()`, and bounded OpenCV decoding (`2048x1347` to `2048x1536` px).
- **Perceptual duplicate heuristic (`p17.perceptual.v1`):** `0` exact duplicates; `13` near-duplicate pairs across `32` micrographs (expected due to sequential/same-stub imaging runs; must share `acquisition_group_key`).

## Intended Tier 1 Use (`P59`–`P62`)

- Benchmark classical segmentation/watershed (`particle_inspection.py`) and segmentation/morphology pipelines against micron-annotated particle counts, equivalent diameters, aspect ratios, circularities, and `.npz` mask baselines.

## Mandatory Conditions & Non-Claims

- **Modality condition:** SEM micrographs differ fundamentally from macro RGB benchtop camera optics (grayscale electron-beam contrast vs RGB diffuse lighting, depth of field, specular reflections).
- Never cite SEM particle results as Tier 2 macro-camera accuracy.
- Always group splits by stub/sample identifier (`zenodo23498332:{sample_or_stub_prefix}:{mag_group}`).
