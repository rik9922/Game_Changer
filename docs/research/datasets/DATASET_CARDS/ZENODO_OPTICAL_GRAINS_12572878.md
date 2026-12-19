# Dataset Card — Zenodo Optical Grain Size Dataset (`10.5281/zenodo.12572878`)

- **Dataset ID:** `zenodo_optical_grains_12572878`
- **Title:** Supplementary Dataset for "Grain Size Measurements of the Eolian Stimson Formation, Gale Crater, Mars and Implications for Sand Provenance and Paleoatmospheric Conditions"
- **Creator:** Sarah Preston
- **DOI:** `10.5281/zenodo.12572878`
- **Official URL:** `https://zenodo.org/records/12572878`
- **Downloaded Archive:** `Preston et al Stimson Grain Size Data.zip` (`https://zenodo.org/api/records/12572878/files/Preston%20et%20al%20Stimson%20Grain%20Size%20Data.zip/content`)
- **Verified Licence:** `CC BY 4.0` (`https://creativecommons.org/licenses/by/4.0/`)
- **P58 Approval Status:** **`APPROVED_WITH_CONDITIONS`**
- **P58 Acquisition Status:** **`ACQUIRED_AND_VERIFIED`**

## Observed Archive & Extracted Inventory (`2026-12-17`)

- **Archive size:** `33,206,343` bytes (`31.67 MiB`)
- **Official Zenodo MD5 (`MATCHED`):** `d927bae6b6c92d13d19f97bb8e48c4a0`
- **Archive SHA-256:** `5b198675834ab555223bc46a2e79abf160b8336756444511181deb8efedc451d`
- **Manifest file:** [`zenodo_optical_grains_12572878.sha256.json`](../../../../data/manifests/datasets/zenodo_optical_grains_12572878.sha256.json)
- **Extracted files:** `33` verified content files (`70` raw archive entries across `33,817,033` B, with `37` upstream `__MACOSX`/`._*`/`.DS_Store` sidecars cleanly filtered by `_is_macos_archive_sidecar`):
  - `8` primary **MAHLI RGB optical close-up images** (`MAHLI images/*.png`, `1584x1184` px): `Devon`, `Ivanhoe`, `Conniption`, `Vandalia`, `Ennis`, `BrukkarosDRT`, `Kasane`, `MeobDRT`. **All `8 / 8` `.png` images passed magic-byte, Pillow, and OpenCV checks with `0` quarantined, `0` exact duplicates, and `0` near-duplicate pairs.**
  - `8` primary **ImageJ grain-measurement CSV tables** (`Grain size measurements/*Results.csv`, `2,643` total grain measurement rows: Brukkaros `393`, Conniption `297`, Devon `368`, Ennis `477`, Ivanhoe `293`, Kasane `237`, MeobDRT `305`, Vandalia `273`) with `Area`, `Mean`, `Perim.`, `BX`, `BY`, `Width`, `Height`, `Major`, `Minor`, `Angle`, `Circ.` columns.
  - `8` **ImageJ ROI archives** (`ROIs/*RoiSet.zip`) and `9` **GRADISTAT PDFs** (`GRADISTAT results/*.pdf`).

## Intended Tier 1 Use (`P59`–`P62`)

- Benchmark optical close-up particle/rock grain segmentation (`particle_inspection.py`) against human-traced ImageJ `RoiSet.zip` regions and grain-size (`Major`/`Minor`/`Area`/`Circ.`) distributions on real RGB close-up photography.

## Mandatory Conditions & Non-Claims

- Source images are Mars Hand Lens Imager (MAHLI) sedimentary rock outcrop close-ups rather than loose dry laboratory grains on a homogeneous matte tray; foreground-background separation is significantly harder (cemented sandstone matrix) and tests `particle_inspection.py` edge cases honestly.
- Never claim calibrated physical `mm` accuracy without matching MAHLI standoff distance metadata or explicit Tier 2 benchtop calibration.
