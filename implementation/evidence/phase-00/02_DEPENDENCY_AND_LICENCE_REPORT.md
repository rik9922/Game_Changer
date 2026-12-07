# Phase 00 — Dependency, Runtime, and Licence Report

**Audit date:** 2026-12-07  
**Hardware:** Apple MacBook Air (`Mac17,3`), Apple M5 (10 CPU cores, 8 GPU cores, Metal 4), 16 GB unified memory, ~118 GiB free disk on `/`.

---

## 1. Local Toolchain & Runtimes

| Tool / Runtime | Observed Version / Path | Notes |
| :--- | :--- | :--- |
| macOS | `27.2.1` (Build `26B131`) | Apple Silicon (`arm64`) |
| Node.js | `v26.7.0` (`/opt/homebrew/bin/node`) | Active LTS candidate; zero native addons in Phase 1 |
| pnpm | `11.22.0` | Workspace package manager |
| PostgreSQL | `17.10` (`postgresql@17` running on `127.0.0.1:5432`) | `postgresql@18`, `mysql@8.4`, `redis` stopped cleanly |
| `uv` | `0.12.9` | Python versions installed: `3.12.14`, `3.13.15`, `3.14.7` |
| `ruff` | `0.17.6` | Installed via Homebrew |
| `ast-grep` | `0.51.3` | Installed via Homebrew |
| `mkcert` | `v1.4.4` | Installed via Homebrew (`mkcert -install` pending interactive run) |
| `ffmpeg` | `9.0.1` | Installed via Homebrew |
| `cmake` / `rustc` / `docker` | Not installed | Python dependencies must use prebuilt `macos_arm64` wheels |

---

## 2. Direct npm Dependencies & Licences (`node_modules` Verified)

| Package | Workspace | Spec | Installed | Licence | Paid / Key Required? |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `@types/node` | root (`dev`) | `^22.15.0` | `22.20.7` | `MIT` | No |
| `tsx` | root (`dev`) | `^4.19.3` | `4.23.15` | `MIT` | No |
| `typescript` | root (`dev`) | `^5.8.2` | `5.9.3` | `Apache-2.0` | No |
| `vitest` | root (`dev`) | `^3.1.1` | `3.2.7` | `MIT` | No |
| `@sinclair/typebox` | `api-contracts`, `api` | `^0.34.28` | `0.34.52` | `MIT` | No |
| `fastify` | `api` | `^5.3.2` | `5.12.8` | `MIT` | No |
| `@fastify/cookie` | `api` | `^11.0.2` | `11.1.5` | `MIT` | No |
| `@fastify/cors` | `api` | `^11.0.0` | `11.4.3` | `MIT` | No |
| `@fastify/rate-limit` | `api` | `^10.2.2` | `10.3.0` | `MIT` | No |
| `@fastify/type-provider-typebox` | `api` | `^5.1.0` | `5.2.0` | `MIT` | No |
| `dotenv` | `api` | `^16.5.0` | `16.6.1` | `BSD-2-Clause` | No |
| `drizzle-orm` | `api` | `^0.41.0` | `0.41.0` | `Apache-2.0` | No |
| `pg` | `api` | `^8.15.6` | `8.23.1` | `MIT` | No |
| `@types/pg` | `api` (`dev`) | `^8.11.13` | `8.23.1` | `MIT` | No |
| `react` | `web` | `^19.1.0` | `19.3.1` | `MIT` | No |
| `react-dom` | `web` | `^19.1.0` | `19.3.1` | `MIT` | No |
| `@types/react` | `web` (`dev`) | `^19.1.2` | `19.3.3` | `MIT` | No |
| `@types/react-dom` | `web` (`dev`) | `^19.1.1` | `19.3.0` | `MIT` | No |
| `@vitejs/plugin-react` | `web` (`dev`) | `^4.3.4` | `4.7.0` | `MIT` | No |
| `vite` | `web` (`dev`) | `^6.2.5` | `6.4.6` | `MIT` | No |

**Zero-cost verification:** All direct dependencies use permissive open-source licences (`MIT`, `Apache-2.0`, `BSD-2-Clause`) with `₹0` spend and no mandatory cloud APIs or accounts.
