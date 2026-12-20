# 2026-12-20 — Live Interaction, Focus and Unit Sync Audit

- **Trigger:** Live user testing on `http://localhost:5173/` exposed focus duplication, nested-button visual mismatch, and click/navigation layout jank missed by static PNG checks.
- **Measured defects before fix (Playwright forensic probe):**
  - `.kds-detail__segment` and `.kds-alerts__tabs` rendered `52px` bordered boxes containing `44px` bordered buttons (`+8px` taller than adjacent `44px` `.kds-select`/`.kds-btn`).
  - Clicking `<g class="kds-usage-chart__col">` painted Chrome UA `outline: 5px auto rgb(16, 16, 16)`.
  - Clicking `<select>`/`<input>` painted concentric `border-color` + `1px` gap + `2px` outline (`outlineOffset: 1px`).
  - `useAsyncData` reset `loading = true` on every reload/filter/toggle/date click, collapsing lists/charts into loading banners; missing `scrollbar-gutter: stable` shifted pages `17px` across routes and dialogs.
- **Fixes applied & verified:**
  - Replaced nested segment wrappers with flat joined `44px` split-controls (`alignments: []` across all 6 routes).
  - Added `:focus { outline: none; }` + `:focus-visible`, fused input/select focus (`outlineOffset: 0px`), moved SVG focus to inner `<rect>` strokes, moved Switch focus to `.kds-switch__track`, focused Dialog body inputs first, blurred `ChildSwitcher` on change.
  - Added `html { overflow-y: scroll; scrollbar-gutter: stable; }`, `useAsyncData` `keepPreviousData` (`loading` vs `refreshing`), optimistic toggles in `Rules`/`Alerts`, and hover/focus route preloading (`client/src/routes/loaders.js`).
  - Removed `.kds-btn:active` `translateY(1px)`, stabilized tab `font-weight: 500`, locked `.kds-switch__label` (`58px`), removed `margin-top: -8px` hack.
- **Post-fix probe:** `nested: []`, `alignments: []`, SVG click `outline: none`, `select`/`input` `outlineOffset: 0px`, `0px` wipe-jump on switch/tab/date clicks, Client `20/20`, Server `27/27`.
