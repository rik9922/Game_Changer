# Effects, Motion & Interaction Specification (`Part 11`)

**Phase:** `P44` (`Phase 3`)  
**Guiding Principle:** Smoothness communicates system state cleanly—**live camera preview & worker inference always outrank decorative effects**. Zero GPU-heavy backdrop blurs over running video elements, zero animated fake scanning lines over unanalyzed frames, and 100% `prefers-reduced-motion` compliance.

---

## 1. Authoritative Timing Scale (`Part 11.6`)

| Interaction Class | Duration Token | Range | Easing | Reduced Motion Behavior |
| :--- | :--- | :--- | :--- | :--- |
| Button press / focus ring | `--cip-motion-fast` (`130 ms`) | `100–160 ms` | `--cip-ease-standard` | `0 ms` (instant state) |
| Hover surface tint | `--cip-motion-fast` (`160 ms`) | `140–200 ms` | `ease-out` | `0 ms` |
| Tooltip appear | `--cip-motion-fast` (`140 ms`) | `120–180 ms` | `ease-out` | `0 ms` |
| Dropdown / Popover / Combobox | `180 ms` | `150–220 ms` | `--cip-ease-standard` | `0 ms` |
| Status badge transition | `--cip-motion-base` (`200 ms`) | `160–240 ms` | `--cip-ease-standard` | `0 ms` |
| Modal / Confirmation dialog | `--cip-motion-modal` (`220 ms`) | `180–260 ms` | `--cip-ease-standard` | `0 ms` |
| Drawer / Sidebar collapse / Bottom sheet | `240 ms` | `200–300 ms` | `--cip-ease-standard` | `0 ms` |
| Page transition fade | `200 ms` | `180–280 ms` | `--cip-ease-standard` | `0 ms` |
| Non-live Chart entrance (Overview/Reports) | `--cip-motion-chart` (`360 ms`) | `300–500 ms` | `--cip-ease-standard` | Disabled (render final state) |

---

## 2. Live Analysis & Scientific Canvas Motion Rules (`Part 11.3`–`11.5`)

1. **Zero Video Animation / Zero Fake Scanning Theatre:** Never overlay animated radar sweeps, fake blur/sharpen filters, or synthetic frame-rate pulses when inference is loading, paused, or stalled.
2. **Coordinate-Locked Detections:** Overlay transforms bind directly to actual video intrinsic dimensions mapped to container `object-fit: contain` bounds—CSS layout transitions on parent drawers/panels must never desynchronize detection boxes from video frames.
3. **Track & Detection Transitions:**
   - New detection/track ID enters cleanly without strobing/flashing (`<= 140 ms` fade; zero continuous pulse).
   - Stationary bounding boxes smooth only subtle detector jitter when configured by Task Pack (`stationary_bench`); active numeric values remain cleanly readable to screen readers.
   - `Live` status dot uses subtle opacity breathe (`2.4 s` slow cycle) **only** when `status === 'inference_active'` and stops completely under `prefers-reduced-motion: reduce`.
4. **Canvas Workbench Interactions (`P23`/`P27` preserved):** Smooth `requestAnimationFrame` zoom/pan viewport transform, crisp vertex snap handles (`10x10px` hit target), split-wipe drag without re-decoding image layers, and timeline marker entry without full-list re-animation.
5. **Restrained Glass Layering:** Use `backdrop-filter: blur(14px)` sparingly on static sticky topbars, public feature cards, and floating Studio control strips — **never** nested blur stacks or full-viewport blurs during active WebSocket streaming.
