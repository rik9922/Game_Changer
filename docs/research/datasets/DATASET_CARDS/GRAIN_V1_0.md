# Dataset Card — GRAIN V1.0 Sand Particle Dataset

- **Dataset ID:** `grain_v1_0`
- **Title:** GRAIN: Geotechnical Repository of Annotated Individual-Particle Images V1.0
- **Creators:** Linzhu Li, Magued Iskander
- **DOI:** `10.17632/b935grbkxm.1`
- **Official URL:** `https://data.mendeley.com/datasets/b935grbkxm/1`
- **Verified Licence:** `CC BY 4.0` (`http://creativecommons.org/licenses/by/4.0`)
- **P58 Approval Status:** **`APPROVED`**
- **P58 Acquisition Status:** Metadata & official SHA-256 catalog verified (`246` sample catalog entries recorded in [`grain_v1_0.official_catalog.sha256.json`](../../../../data/manifests/datasets/grain_v1_0.official_catalog.sha256.json)); binary file downloads **`BLOCKED_BY_EXTERNAL_INPUT`** (`HTTP 403 cf-mitigated: challenge` on `data.mendeley.com/public-files/`).

## Observed FAIR API Inventory (`2026-12-17`)

- **Total items in Mendeley linkset:** `6,006` (`6` `.xlsx` descriptor spreadsheets + `6,000` `image/png` particle silhouettes across `6` sand folders).
- **Sand origin spreadsheets (`sha256` verified from Mendeley API):**
  - `capecod.xlsx` (`115,673` bytes, SHA-256 `50b4c972de597055601b5a339c920299242ccc7a0e7f33706f132c299abe3854`)
  - `fijipink.xlsx` (`97,133` bytes, SHA-256 `d4f667629b7c0cc7803ba67ca1256077f33e7167aacf927404493d5350c06469`)
  - `hawaii.xlsx` (`116,530` bytes, SHA-256 `298ad8ddea0dfc3666ba721aec47d3bd77a67e8a13efc80ccd123cf23eba7e20`)
  - `ottawa1220.xlsx` (`96,426` bytes, SHA-256 `c83c6481d004789f867c7823261983a3de460f554c2347e30b68805db9ca9ae3`)
  - `peaceriver.xlsx` (`114,645` bytes, SHA-256 `a1e5379a18f2da0485490ed7320950e750b497eb63f042a1d54b1c517907850b`)
  - `vieques.xlsx` (`115,800` bytes, SHA-256 `3b4081939e8cbf8cdd3ecc164655cba46e3950f2a2a7a5fc1713986e6be2d647`)
- **Sample filename convention observed in catalog:** `EQPC=<diameter>-frame=<idx>.png`.

## Intended Tier 1 Use (`P59`–`P62`)

- Benchmark `particle_inspection.py` shape/size descriptors (`EQPC`, sphericity, circularity, aspect ratio) and sand-origin classification (`6` classes) once locally ingested via `--grain-local-zip`.

## Known Limitations & Non-Claims

- Silhouettes are pre-isolated binary/cutout grain views rather than full cluttered multi-grain conveyor scenes.
- Automated download was intentionally not bypassed; binary verification awaits manual browser ZIP download + `--grain-local-zip`.
- Does **not** substitute for Tier 2 physical macro-camera tray qualification.
