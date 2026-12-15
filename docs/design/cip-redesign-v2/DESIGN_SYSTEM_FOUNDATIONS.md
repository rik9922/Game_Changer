# CIP Redesign v2 — Design System Foundations (v1.0 — WCAG 2.1 AA Verified)

**Phase:** `P44` (`Phase 3` Design System & Asset Package)  
**Scope:** Authoritative Dual-Theme Visual Design System replacing v0.1 drafts. Production CSS/TS migration occurs in Phase 4 (`P45`).  
**Machine Tokens:** [`tokens/tokens.json`](./tokens/tokens.json) and [`tokens/tokens.css`](./tokens/tokens.css) (`32/32` Light + Dark contrast pairs verified >= 4.5:1 via `verify_tokens_wcag.py`).

---

## 1. Visual Identity & Theme Parity (`Part 7`)

- **Light Theme (Default Public & PWA Workspace):** Pale icy-blue canvas (`#F2F6FC` / `#EAF1FA`), crisp pure white & subtle translucent glass cards (`rgba(255,255,255,0.78)`), deep navy ink (`#101B31`), hairline cool borders (`#DCE5F0`), dark navy navigation rail (`#0B1B33`), and emerald primary actions (`#067A62` on white `5.2:1+`).
- **Dark Theme (First-Class Full Coverage + High-Focus Studio):** Deep navy/blue-black surfaces (`#0A1426` canvas, `#111F36` card, `#152642` soft panel — never flat pure black or harsh neon), cool light ink (`#EAF1FB`), muted navy-slate labels (`#8EA2C0`), luminous teal-emerald CTA (`#12B592` with dark ink `#06201D`), and restrained cyan/blue/violet/amber telemetry.

---

## 2. Verified Semantic Color Matrix

| Semantic Token | Light Value | Dark Value | WCAG AA Rule |
| :--- | :--- | :--- | :--- |
| `bg.canvas` / `bg.canvasAlt` | `#F2F6FC` / `#EAF1FA` | `#0A1426` / `#0D1B30` | Canvas backdrop |
| `surface.default` / `surface.soft` | `#FFFFFF` / `#F8FAFE` | `#111F36` / `#152642` | Card containers |
| `surface.glass` | `rgba(255,255,255,0.78)` | `rgba(21,38,66,0.72)` | Used sparingly on hero/floating bars |
| `border.default` / `border.strong` | `#DCE5F0` / `#B6C6DB` | `#223656` / `#37527C` | Crisp 1px card & table separation |
| `text.primary` / `text.secondary` | `#101B31` / `#4B5970` | `#EAF1FB` / `#AEC0D9` | Body & metadata (`>= 6.5:1`) |
| `text.muted` | `#57677D` *(fixed from v0.1 `#76839A`)* | `#8EA2C0` | Captions & telemetry (`>= 5.0:1`) |
| `action.primary` + `text.onPrimary` | `#067A62` + `#FFFFFF` *(fixed from `#078C70`)* | `#12B592` + `#06201D` | Primary CTAs (`>= 4.5:1`) |
| `nav.bg` / `nav.activeBg` / `nav.activeText` | `#0B1B33` / `#0F3A38` / `#4CE0BE` | `#07111F` / `#0F3A38` / `#5DF0CD` | App sidebar & Admin console rail |
| `status.success` / `status.info` / `status.violet` | `#0E7452` / `#255EC4` / `#5B4BD6` | `#44D9A6` / `#7CB2FF` / `#A99DFF` | Always paired with icon + text |
| `status.warning` / `status.danger` | `#96590A` / `#BA3434` | `#F2B055` / `#F58686` | Degraded, alerts & errors only |

**Data-Visualization Palette (6-Color Blind-Safe Order):** `chart-1` Emerald, `chart-2` Blue, `chart-3` Violet, `chart-4` Amber, `chart-5` Cyan, `chart-6` Red (reserved strictly for failure/error series). Overlays always combine stroke style, label pill, and `#track_id`.

---

## 3. Typography, Layout, Grid & Elevation (`Part 10.1`)

- **Fonts:** `"Inter"`, `"Geist Variable"`, fallback system sans; `"JetBrains Mono"`, `"Geist Mono Variable"` with `font-variant-numeric: tabular-nums` for FPS, latency, SHA-256 digests, calibration errors, and dimensions.
- **Scale (`px / lineHeight / weight`):** Display `52/58/700` (hero only), H1 `30/38/600`, H2 `22/30/600`, H3 `17/24/600`, Body `14/21/400`, Label `12/18/500`, Micro `11/16/500`.
- **Spacing & Grid:** `4 / 8 / 12 / 16 / 24 / 32 / 48 / 64` px; 12-column responsive grid (`24px` gutter desktop, `16px` tablet/mobile).
- **Breakpoints:** `1440` (Desktop), `1280` (Compact Desktop), `1024` (Tablet Landscape), `768` (Tablet Portrait), `390` (Mobile), `360` (Compact Mobile).
- **Radii & Elevation:** `6px` inputs/chips, `10px` buttons, `14px` cards, `20px` hero stage/cards, `9999px` pills; `e0` (`none`), `e1` (`0 1px 2px`), `e2` (`0 8px 24px`), `e3` (`0 24px 64px` modals).
- **Layering (`z-index`):** `base: 1`, `overlay: 20`, `sticky: 40`, `drawer: 60`, `modal: 80`, `toast: 100`.

---

## 4. Product Honesty & Scientific Integrity Rules Enforced Across All Screens

1. Placeholder metrics in design frames always show a visible `DEMO DATA` or `ILLUSTRATIVE DATA` pill — never fake `"99.99% Uptime"`, `"Start Free Trial"`, `"Camera AI"`, or multi-node GPU clusters (`Worker gpu-03`).
2. `Preview FPS`, `Inference FPS`, and `End-to-End Latency` are separate indicators; stopped streams show an explicit `STALE` age counter.
3. Pixel measurements display grey `px` badges; `mm` / `mm²` display only with active verified calibration + `± uncertainty`.
4. Live Task Pack screens display real compatible models (e.g., `particle-inspection@0.1.0`, `compact_grid_detector_onnx` MIT/Apache-2.0) — **never AGPL-3.0 `YOLOv8`**.
5. Unimplemented screens in Phases 4–14 remain explicitly marked `proposed` in [`SCREEN_INDEX.md`](./SCREEN_INDEX.md).
