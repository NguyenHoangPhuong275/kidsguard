# 2026-12-20 — UI v4 Light Editorial Redesign Audit

- **Scope:** Full light-theme overhaul replacing v3 generic Tailwind-slate/pill UI across all 7 pages, 18 UI/chart components, and 25 stylesheets.
- **Key defects resolved:**
  - Replaced cliché shield+checkmark mark with geometric `K` monogram (`BrandMark.jsx`, `favicon.svg`).
  - Shifted to Warm Archival Paper (`#f6f5f0`), Crisp White (`#ffffff`), Warm Carbon (`#1c1b18`), Prussian (`#1d4e78`), flat `1px` borders (`box-shadow: none`), and weight ceiling `600`.
  - Replaced floating pill dock with `60px` flat topbar and bottom-border active underline (`Header.jsx`).
  - Eliminated 450px void on `Overview` (3 horizontal bands), 65% void on `Children` (4-col strip + grouped directory, untruncated email/birth year), orphan 9th card & duplicate package text on `Rules` (child-grouped 1-row list + Braun `Switch` + `formatRuleParts`), and 294px right overhang on `Settings`.
  - Retired `RingGauge` (identical 100%-clamped donuts for `152%` vs `217%`); shipped shared-axis CSS `QuotaBullet` with crisp `12px` HTML captions (fixing 10 `<svg height="auto">` Chrome console errors).
  - Upgraded `UsageChart` to Split-at-Limit bars with right gutter, `DailyHeatmap` to full-width cells + 3-col footer, and `AppRanking` to HTML rows + per-row SVG split-bars (`13px` mobile legibility).
  - Fixed `375px` mobile `ChildDetail` table clipping and `Sidebar` inset `::before` active bar.
- **Verified metrics:** Client `12/12` → `20/20`, Server `24/24` → `27/27`, 11/11 Chrome E2E screenshots (`0` errors, `scrollWidth === 375` on all 6 mobile routes).
